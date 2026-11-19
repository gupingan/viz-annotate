import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue';

/** 一步历史：值加选区 */
interface Snap {
  value: string;
  start: number;
  end: number;
}

/** 一个框最多留这么多步 */
const MAX_STEPS = 200;

/** 连着敲的字多久内合成一步 */
const COALESCE_MS = 700;

/**
 * 一个输入框自己的撤销历史。
 *
 * 浏览器的原生撤销不是按框隔离的：页面上有两个输入框时，在这个框里按 Ctrl+Z
 * 可能撤掉另一个框里刚打的字，还把焦点一并送过去。自己记一份，一框一栈。
 *
 * 只记用户敲进去的字。外部写值（v-model 回填、程序化清空）会整栈重置 ——
 * 那种改动不是用户敲的，撤回去只会更乱。
 */
export function useTextUndo<T>(
  input: Ref<HTMLInputElement | HTMLTextAreaElement | undefined>,
  model: Ref<T>,
) {
  /** 各步状态，`cursor` 指向当前这一步 */
  let steps: Snap[] = [];
  let cursor = 0;
  /** 上一步是不是连续键入，用它决定要不要合并 */
  let lastTyping = false;
  let coalesceUntil = 0;
  /** 自己写值时会补发一个 input 事件，那一下不要再记一步 */
  let applying = false;

  function snap(el: HTMLInputElement | HTMLTextAreaElement): Snap {
    // number 这类 input 不开放选区，selectionStart 取不到
    return {
      value: el.value,
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  }

  function reset(el: HTMLInputElement | HTMLTextAreaElement) {
    steps = [snap(el)];
    cursor = 0;
    lastTyping = false;
    coalesceUntil = 0;
  }

  /** 记一步。连续键入且没敲到词边界时并进当前这一步 */
  function push(el: HTMLInputElement | HTMLTextAreaElement, typing: boolean) {
    const merging = typing && lastTyping && Date.now() < coalesceUntil;
    if (merging) {
      steps[cursor] = snap(el);
    } else {
      steps = steps.slice(0, cursor + 1);
      steps.push(snap(el));
      cursor = steps.length - 1;
      if (steps.length > MAX_STEPS) {
        steps.shift();
        cursor -= 1;
      }
    }
    lastTyping = typing;
    coalesceUntil = Date.now() + COALESCE_MS;
  }

  function apply(el: HTMLInputElement | HTMLTextAreaElement, s: Snap) {
    applying = true;
    el.value = s.value;
    try {
      el.setSelectionRange(s.start, s.end);
    } catch {
      // number 这类 input 不开放选区
    }
    // 值是自己改的，不发事件外面（v-model）就不知道
    el.dispatchEvent(new Event('input', { bubbles: true }));
    applying = false;
    lastTyping = false;
    coalesceUntil = 0;
  }

  function undo() {
    const el = input.value;
    if (!el || cursor <= 0) return;
    cursor -= 1;
    apply(el, steps[cursor]!);
  }

  function redo() {
    const el = input.value;
    if (!el || cursor >= steps.length - 1) return;
    cursor += 1;
    apply(el, steps[cursor]!);
  }

  function onBeforeInput(e: Event) {
    const el = input.value;
    if (!el || (e as InputEvent).isComposing) return;
    // 选中一段再敲是替换，不能并进上一步，否则撤销会连那次删除一起跳过
    if (el.selectionStart !== el.selectionEnd) lastTyping = false;
  }

  function onInput(e: Event) {
    const el = input.value;
    const ie = e as InputEvent;
    if (!applying && el && !ie.isComposing) {
      // 只有单个可打印字符接着敲才算连续键入，碰到词边界就各占一步
      const typing =
        ie.inputType === 'insertText' && (ie.data ?? '').length === 1 && !/\s/.test(ie.data!);
      push(el, typing);
    }
  }

  function onKeydown(e: Event) {
    const ev = e as KeyboardEvent;
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const key = ev.key.toLowerCase();
    if (key === 'z') {
      ev.preventDefault();
      if (ev.shiftKey) redo();
      else undo();
    } else if (key === 'y') {
      ev.preventDefault();
      redo();
    }
  }

  onMounted(() => {
    const el = input.value;
    if (!el) return;
    reset(el);
    el.addEventListener('beforeinput', onBeforeInput);
    el.addEventListener('input', onInput);
    el.addEventListener('keydown', onKeydown);
  });

  onBeforeUnmount(() => {
    const el = input.value;
    if (!el) return;
    el.removeEventListener('beforeinput', onBeforeInput);
    el.removeEventListener('input', onInput);
    el.removeEventListener('keydown', onKeydown);
  });

  // 外部写值：整栈重置。留着旧栈就会撤回到外部改之前去。
  // post —— v-model 要等这次补丁把 el.value 写上，pre 那会儿读到的还是旧值
  watch(
    model,
    () => {
      const el = input.value;
      if (!el || steps[cursor]?.value === el.value) return;
      reset(el);
    },
    { flush: 'post' },
  );
}
