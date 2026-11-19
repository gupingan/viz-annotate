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

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * 把 [`createTextUndoHistory`] 接到一个输入框上。
 *
 * 浏览器的原生撤销不是按框隔离的：页面上有两个输入框时，在这个框里按 Ctrl+Z
 * 可能撤掉另一个框里刚打的字。装上这个，一个框一份历史，Ctrl+Z / Ctrl+Y /
 * Ctrl+Shift+Z 走自己的栈，浏览器那一下挡掉。
 *
 * 监听跟着 ref 走：元素换掉了就摘旧的挂新的，不是只在 mount 时挂一次 ——
 * 只挂一次的话，元素一重建就变成「拦下了浏览器、自己什么也没做」。
 */
export function useTextUndo(input: Ref<Field | undefined>) {
  let history = createTextUndoHistory({ value: '', start: 0, end: 0 });
  /** 自己写值时补发的那个 input 事件不要再记一步 */
  let applying = false;
  /** 这次编辑是整段替换，不能并进上一步，否则撤销会连那次删除一起跳过 */
  let replacing = false;
  /** 监听挂在哪个元素上。处理器一律用它，不回头去读 ref */
  let bound: Field | null = null;

  function snap(el: Field): TextUndoStep {
    // number 这类 input 不开放选区，selectionStart 取不到
    return {
      value: el.value,
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  }

  function apply(el: Field, step: TextUndoStep) {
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

  /**
   * 值被外部改过（v-model 回填、程序化清空）就整栈重置。
   *
   * 留着旧栈会撤回到外部改之前去，而那一步不是用户敲的。
   * 在撤销这一刻才比对，不挂 watcher —— 挂 watcher 要跟 v-model 的补丁顺序赛跑，
   * 早一步就把刚记的那步当成「外部写值」给抹了。
   */
  function syncExternalWrite(el: Field) {
    if (history.current().value !== el.value) history.reset(snap(el));
  }

  function onBeforeInput() {
    if (bound) replacing = bound.selectionStart !== bound.selectionEnd;
  }

  function onInput(e: Event) {
    const ie = e as InputEvent;
    if (applying || !bound || ie.isComposing) return;
    const kind = replacing ? 'step' : kindOf(ie);
    replacing = false;
    history.push(snap(bound), kind);
  }

  function onKeydown(e: Event) {
    const ev = e as KeyboardEvent;
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const key = ev.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    // 拿得到元素才接管。拦下了又什么都不做，比不拦更糟
    const el = bound;
    if (!el) return;
    ev.preventDefault();
    syncExternalWrite(el);
    const next = key === 'z' && !ev.shiftKey ? history.undo() : history.redo();
    if (next) apply(el, next);
  }

  function detach() {
    if (!bound) return;
    bound.removeEventListener('beforeinput', onBeforeInput);
    bound.removeEventListener('input', onInput);
    bound.removeEventListener('keydown', onKeydown);
    bound = null;
  }

  function attach(el: Field) {
    if (bound === el) return;
    detach();
    bound = el;
    history = createTextUndoHistory(snap(el));
    applying = false;
    replacing = false;
    el.addEventListener('beforeinput', onBeforeInput);
    el.addEventListener('input', onInput);
    el.addEventListener('keydown', onKeydown);
  }

  // 两条通道都要：onMounted 一定拿得到元素，watch 兜住元素被换掉的情况
  onMounted(() => {
    const el = input.value;
    if (el) attach(el);
  });

  watch(input, el => {
    if (el) attach(el);
    else detach();
  });

  onBeforeUnmount(detach);
}
