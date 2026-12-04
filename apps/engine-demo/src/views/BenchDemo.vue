<script setup lang="ts">
/**
 * 引擎性能基准：帧时长、拾取延迟、框选延迟随形状数量的变化。
 *
 * 形状全部铺在视口内，这是标注场景里最坏的一档（每个都要真的画）。
 * pixelRatio 固定 1，否则数字里混着 HiDPI 的像素放大，换台显示器就没法比。
 * 坐标用定种子序列生成，同一台机器重跑能对上。
 */
import { onBeforeUnmount, ref } from 'vue';
import { Layer, Rect, Stage } from '@viz-annotate/canvas-engine';

const COUNTS = [200, 1000, 3000];
const VIEW = { width: 1160, height: 640 };
const WARMUP = 3;
const DRAW_RUNS = 40;
const PICK_RUNS = 300;
const BOX_RUNS = 100;

type Row = {
  n: number;
  drawMean: number;
  drawP95: number;
  pickMean: number;
  pickP95: number;
  boxMean: number;
};

const rows = ref<Row[]>([]);
const running = ref(false);
const status = ref('');
const host = ref<HTMLElement | null>(null);

/** 定种子随机数，保证同一台机器上多次测量可比 */
function makeRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stats(samples: number[]): { mean: number; p95: number } {
  if (!samples.length) return { mean: 0, p95: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((acc, v) => acc + v, 0) / samples.length;
  return { mean, p95: sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)]! };
}

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/** 让出主线程再跑一段同步测量，否则页面看起来像卡死了 */
async function measure(runs: number, once: () => void) {
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    if (i % 20 === 0) await nextFrame();
    const t0 = performance.now();
    once();
    samples.push(performance.now() - t0);
  }
  return samples;
}

async function runOne(n: number): Promise<Row> {
  const el = document.createElement('div');
  el.style.cssText = `position:absolute;left:-99999px;top:0;width:${VIEW.width}px;height:${VIEW.height}px`;
  host.value!.appendChild(el);

  const stage = new Stage({
    container: el,
    width: VIEW.width,
    height: VIEW.height,
    pixelRatio: 1,
  });
  const layer = new Layer({ name: 'bench' });
  const rand = makeRandom(20261204 + n);
  const palette = ['#3b82f6', '#22c55e', '#eab308', '#ef4444', '#a855f7'];

  for (let i = 0; i < n; i++) {
    layer.add(
      new Rect({
        x: rand() * (VIEW.width - 60),
        y: rand() * (VIEW.height - 60),
        width: 20 + rand() * 40,
        height: 14 + rand() * 30,
        fill: palette[i % palette.length],
        stroke: '#0f172a',
        strokeWidth: 2,
        name: `shape-${i}`,
      }),
    );
  }
  stage.add(layer);

  for (let i = 0; i < WARMUP; i++) stage.draw();

  const draw = stats(await measure(DRAW_RUNS, () => stage.draw()));

  // 拾取：随机点，一半落在形状覆盖区里，一半落在空白处
  const probe = Array.from({ length: PICK_RUNS }, () => ({
    x: rand() * VIEW.width,
    y: rand() * VIEW.height,
  }));
  let probeIndex = 0;
  const pick = stats(
    await measure(PICK_RUNS, () => {
      const p = probe[probeIndex % PICK_RUNS]!;
      probeIndex += 1;
      stage.hitTest.hitTestByColor(p.x, p.y);
    }),
  );

  // 框选：覆盖视口中部的四分之一区域
  const box = stats(
    await measure(BOX_RUNS, () =>
      stage.hitTest.boxSelect({
        x: VIEW.width * 0.25,
        y: VIEW.height * 0.25,
        width: VIEW.width * 0.5,
        height: VIEW.height * 0.5,
      }),
    ),
  );

  stage.destroy();
  el.remove();
  return { n, drawMean: draw.mean, drawP95: draw.p95, pickMean: pick.mean, pickP95: pick.p95, boxMean: box.mean };
}

async function run() {
  if (running.value) return;
  running.value = true;
  rows.value = [];
  try {
    for (const n of COUNTS) {
      status.value = `测量中：${n} 个形状`;
      await nextFrame();
      rows.value.push(await runOne(n));
    }
    status.value = `完成于 ${new Date().toLocaleTimeString()}`;
  } finally {
    running.value = false;
  }
}

const fmt = (v: number) => v.toFixed(3);

const markdown = () => {
  const head =
    '| 形状数 | 帧时长均值 | 帧时长 P95 | 拾取均值 | 拾取 P95 | 框选均值 |\n| ---: | ---: | ---: | ---: | ---: | ---: |';
  return [
    head,
    ...rows.value.map(
      r =>
        `| ${r.n} | ${fmt(r.drawMean)} ms | ${fmt(r.drawP95)} ms | ${fmt(r.pickMean)} ms | ${fmt(
          r.pickP95,
        )} ms | ${fmt(r.boxMean)} ms |`,
    ),
  ].join('\n');
};

async function copy() {
  if (!rows.value.length) return;
  await navigator.clipboard.writeText(markdown());
  status.value = 'Markdown 已复制到剪贴板';
}

onBeforeUnmount(() => {
  host.value?.replaceChildren();
});
</script>

<template>
  <div class="flex h-full flex-col items-center gap-4 p-5">
    <div class="text-center">
      <h2 class="text-lg font-semibold">性能基准</h2>
      <p class="mt-0.5 text-xs text-foreground-muted">
        形状铺满视口的最坏情况：帧时长（场景 + 命中两张画布）、随机点拾取、四分之一区域框选
      </p>
    </div>

    <div class="flex items-center gap-3 text-xs">
      <button
        class="rounded border px-3 py-1.5 transition-colors hover:bg-hover disabled:opacity-50"
        :disabled="running"
        @click="run"
      >
        {{ running ? '测量中…' : '开始测量' }}
      </button>
      <button
        class="rounded border px-3 py-1.5 transition-colors hover:bg-hover disabled:opacity-50"
        :disabled="!rows.length"
        @click="copy"
      >
        复制 Markdown
      </button>
      <span class="text-foreground-muted">{{ status }}</span>
    </div>

    <div class="w-full max-w-[860px] overflow-auto">
      <table class="w-full border-collapse text-xs tabular-nums">
        <thead>
          <tr class="border-b text-left text-foreground-muted">
            <th class="py-1.5 pr-4 font-medium">形状数</th>
            <th class="py-1.5 pr-4 font-medium">帧时长均值</th>
            <th class="py-1.5 pr-4 font-medium">帧时长 P95</th>
            <th class="py-1.5 pr-4 font-medium">拾取均值</th>
            <th class="py-1.5 pr-4 font-medium">拾取 P95</th>
            <th class="py-1.5 font-medium">框选均值</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.n" class="border-b border-border/60">
            <td class="py-1.5 pr-4">{{ r.n }}</td>
            <td class="py-1.5 pr-4">{{ fmt(r.drawMean) }} ms</td>
            <td class="py-1.5 pr-4">{{ fmt(r.drawP95) }} ms</td>
            <td class="py-1.5 pr-4">{{ fmt(r.pickMean) }} ms</td>
            <td class="py-1.5 pr-4">{{ fmt(r.pickP95) }} ms</td>
            <td class="py-1.5">{{ fmt(r.boxMean) }} ms</td>
          </tr>
        </tbody>
      </table>
      <p v-if="rows.length" class="mt-3 whitespace-pre-wrap font-mono text-[11px] text-foreground-muted">
        {{ markdown() }}
      </p>
    </div>

    <!-- 被测 Stage 挂在这里，移出可视区但保留尺寸 -->
    <div ref="host" class="relative h-0 w-full overflow-visible" />
  </div>
</template>
