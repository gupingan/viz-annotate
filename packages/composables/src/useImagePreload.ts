import type { Ref } from 'vue';

/** 预加载配置 */
interface PreloadOptions {
  /** 向前（索引更大方向）预取的张数，默认 2 */
  ahead?: number;
  /** 向后（索引更小方向）预取的张数，默认 1 */
  behind?: number;
}

/**
 * 图片预加载：**让浏览器提前把邻近几张取回来**，不是自己搬字节。
 *
 * 旧实现走 IPC 把原图字节整份搬回 JS，再喂给 `<img>`。实测那条 IPC 就占了
 * 整条加载路径的三分之二（348ms / 529ms），而且它是每张图都跑一遍的背景活 ——
 * 切一张图就顺带抢三次 IPC，鼠标掉帧就是这么来的。
 *
 * 现在只负责「提前发起请求」：地址由 `toUrl` 给出，文件 IO 与解码全在浏览器里做，
 * 命中浏览器缓存后切图基本是零成本。这里持有少量 `<img>` 引用，
 * 免得请求还没发完就被回收；旧的放掉，由浏览器自己决定留不留解码结果。
 *
 * 不使用 watch —— 由调用方（loadImage）在合适的时机主动调用 preloadNeighbors()，
 * 避免 watch 与 loadImage 内部的 goToImage 冲突导致重复入队。
 *
 * @param currentIndex - 当前图片索引（来自 store.currentImageIndex）
 * @param imageDir     - 图片目录路径（来自 store.config.image_dir）
 * @param images       - 图片文件名列表（来自 store.images）
 * @param toUrl        - 图片路径 → 可直接赋给 `img.src` 的地址
 */
export function useImagePreload(
  currentIndex: Ref<number>,
  imageDir: Ref<string>,
  images: Ref<string[]>,
  toUrl: (path: string) => string,
  options: PreloadOptions = {},
) {
  const { ahead = 2, behind = 1 } = options;

  /** 已经发起过预取的路径，别重复请求 */
  const requested = new Set<string>();
  /** 持有中的 <img>，数量很小，只是防回收 */
  const holding: HTMLImageElement[] = [];

  function preloadOne(index: number): void {
    const dir = imageDir.value;
    const filename = images.value[index];
    if (!dir || index < 0 || index >= images.value.length || !filename) return;

    const path = `${dir}/${filename}`;
    if (requested.has(path)) return;
    requested.add(path);

    const img = new Image();
    img.onload = img.onerror = () => {
      // 取完就放手，别把解码结果一直攥着吃内存
      const at = holding.indexOf(img);
      if (at >= 0) holding.splice(at, 1);
    };
    img.src = toUrl(path);
    holding.push(img);
  }

  /**
   * 预取当前图片的邻近图片。
   * 由 loadImage 在当前图片加载完成后主动调用，不依赖 watch。
   */
  function preloadNeighbors(): void {
    const idx = currentIndex.value;
    const count = images.value.length;
    for (let i = idx + 1; i <= Math.min(idx + ahead, count - 1); i++) preloadOne(i);
    for (let i = idx - 1; i >= Math.max(idx - behind, 0); i--) preloadOne(i);
  }

  return { preloadNeighbors };
}
