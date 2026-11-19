import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue';
import { createTextUndoHistory, type TextUndoKind, type TextUndoStep } from './textUndoHistory';

/** 一次编辑要不要并进上一步 */
function kindOf(e: InputEvent): TextUndoKind {
  const ch = e.data ?? '';
  if (e.inputType === 'insertText' && ch.length === 1) {
    // 词边界收口，这样一次 Ctrl+Z 退一个词
    return /\s/.test(ch) ? 'break' : 'typing';
  }
  return 'step';
}

/**
 * 把 [`createTextUndoHistory`] 接到一个输入框上。
 *
 * 浏览器的原生撤销不是按框隔离的：页面上有两个输入框时，在这个框里按 Ctrl+Z
 * 可能撤掉另一个框里刚打的字。装上这个，一个框一份历史，Ctrl+Z / Ctrl+Y /
 * Ctrl+Shift+Z 走自己的栈，浏览器那一下挡掉。
 *
 * 只记用户敲进去的字：外部写值（v-model 回填、程序化清空）会整栈重置，
 * 那种改动不是用户敲的，撤回去只会更乱。
 */
export function useTextUndo<T>(
  input: Ref<HTMLInputElement | HTMLTextAreaElement | undefined>,
  model: Ref<T>,
) {
  let history = createTextUndoHistory({ value: '', start: 0, end: 0 });
  /** 自己写值时补发的那个 input 事件不要再记一步 */
  let applying = false;
  /** 这次编辑是整段替换，不能并进上一步，否则撤销会连那次删除一起跳过 */
  let replacing = false;

  function snap(el: HTMLInputElement | HTMLTextAreaElement): TextUndoStep {
    // number 这类 input 不开放选区，selectionStart 取不到
    return {
      value: el.value,
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  }

  function apply(el: HTMLInputElement | HTMLTextAreaElement, step: TextUndoStep) {
    applying = true;
    el.value = step.value;
    try {
      el.setSelectionRange(step.start, step.end);
    } catch {
      // number 这类 input 不开放选区
    }
    // 值是自己改的，不发事件外面（v-model）就不知道
    el.dispatchEvent(new Event('input', { bubbles: true }));
    applying = false;
  }

  function onBeforeInput() {
    const el = input.value;
    if (el) replacing = el.selectionStart !== el.selectionEnd;
  }

  function onInput(e: Event) {
    const el = input.value;
    const ie = e as InputEvent;
    if (applying || !el || ie.isComposing) return;
    const kind = replacing ? 'step' : kindOf(ie);
    replacing = false;
    history.push(snap(el), kind);
  }

  function onKeydown(e: Event) {
    const ev = e as KeyboardEvent;
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const key = ev.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    ev.preventDefault();
    const el = input.value;
    if (!el) return;
    const next = key === 'z' && !ev.shiftKey ? history.undo() : history.redo();
    if (next) apply(el, next);
  }

  onMounted(() => {
    const el = input.value;
    if (!el) return;
    history = createTextUndoHistory(snap(el));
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
      if (!el || history.current().value === el.value) return;
      history.reset(snap(el));
    },
    { flush: 'post' },
  );
}
