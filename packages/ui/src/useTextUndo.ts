import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue';
import { createTextUndoHistory, type TextUndoKind, type TextUndoStep } from './textUndoHistory';

type Field = HTMLInputElement | HTMLTextAreaElement;

/** 一次编辑归到哪一步，以及要不要就此收口 */
function classify(e: InputEvent): { kind: TextUndoKind; closes: boolean } {
  const data = e.data ?? '';
  if (e.inputType === 'insertText' && data.length === 1) {
    // 词边界收口，一次 Ctrl+Z 退一个词
    return { kind: 'insert', closes: /\s/.test(data) };
  }
  if (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward') {
    return { kind: 'delete', closes: false };
  }
  return { kind: 'step', closes: false };
}

/** 这两下是浏览器自己在改值，不是用户敲的，不进我们的栈 */
function isBrowserHistory(e: InputEvent) {
  return e.inputType === 'historyUndo' || e.inputType === 'historyRedo';
}

/**
 * 把 [`createTextUndoHistory`] 接到一个输入框上。
 *
 * 浏览器的原生撤销不按框隔离：页面上有两个输入框时，在这个框里按 Ctrl+Z
 * 可能撤掉另一个框里刚打的字。装上这个，一个框一份历史，Ctrl+Z / Ctrl+Y /
 * Ctrl+Shift+Z 走自己的栈，浏览器那一下挡掉。
 *
 * 监听跟着 ref 重建：只在 mount 挂一次的话，元素被替换后浏览器那一下仍被挡掉，
 * 自己却不再记步。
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
    replacing = false;
    el.value = step.value;
    try {
      el.setSelectionRange(step.start, step.end);
    } catch {
      // 见 snap
    }
    // 值是自己改的，不发事件外面（v-model）就不知道
    el.dispatchEvent(new Event('input', { bubbles: true }));
    applying = false;
  }

  /**
   * 值被外部改过（v-model 回填、程序化清空）就整栈重置：留着旧栈，撤销会跨到用户
   * 没敲过的那一步。
   *
   * 比对放在 beforeinput，那时 DOM 还是编辑前的值，跟栈顶对不上就说明中间有人写过。
   * 不挂 watcher：watcher 要跟 v-model 的补丁顺序赛跑，早一步就把刚记的那步当成
   * 外部写值抹掉。
   */
  function syncExternalWrite(el: Field) {
    if (history.current().value !== el.value) history.reset(snap(el));
  }

  function onBeforeInput(e: Event) {
    const ie = e as InputEvent;
    if (!bound || ie.isComposing) return;
    // 浏览器那两下挡掉，否则同时开着两条撤销通道
    if (isBrowserHistory(ie)) {
      ie.preventDefault();
      return;
    }
    syncExternalWrite(bound);
    replacing = bound.selectionStart !== bound.selectionEnd;
  }

  function onInput(e: Event) {
    const ie = e as InputEvent;
    if (applying || !bound || ie.isComposing || isBrowserHistory(ie)) return;
    const { kind, closes } = replacing ? { kind: 'step' as const, closes: false } : classify(ie);
    replacing = false;
    history.push(snap(bound), kind);
    if (closes) history.close();
  }

  function onKeydown(e: Event) {
    const ev = e as KeyboardEvent;
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    // 键位按 code 认一份：非拉丁键盘布局下 ev.key 不是 z/y
    const key = ev.key.toLowerCase();
    const undo = key === 'z' || ev.code === 'KeyZ';
    const redo = key === 'y' || ev.code === 'KeyY';
    if (!undo && !redo) return;
    // 拿得到元素才接管。拦下了又什么都不做，比不拦更糟
    const el = bound;
    if (!el) return;
    ev.preventDefault();
    syncExternalWrite(el);
    const next = undo && !ev.shiftKey ? history.undo() : history.redo();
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
