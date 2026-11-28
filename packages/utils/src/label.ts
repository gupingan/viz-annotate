/** 重名的标签名，按首次出现顺序。名字先 trim，空名不参与比较 */
export function duplicateLabelNames(labels: readonly { name: string }[]): string[] {
  const seen = new Set<string>();
  const dup: string[] = [];
  for (const label of labels) {
    const name = label.name.trim();
    if (!name) continue;
    if (seen.has(name)) {
      if (!dup.includes(name)) dup.push(name);
    } else {
      seen.add(name);
    }
  }
  return dup;
}

/** 画布直接读名字与颜色，任一变了该标签下的形状就得重推 */
export function labelFingerprint(label: { name: string; color?: string }): string {
  return `${label.name}|${label.color ?? ''}`;
}

/**
 * 两份指纹表之间有变化的标签 id。
 *
 * `prev` 为空表示还没有基线，一律视为没变：刚拿到标签时画布本来就按当前标签重建过。
 */
export function changedLabelIds(
  prev: ReadonlyMap<string, string>,
  next: ReadonlyMap<string, string>,
): Set<string> {
  const changed = new Set<string>();
  if (prev.size === 0) return changed;
  for (const [id, fp] of next) {
    if (prev.get(id) !== fp) changed.add(id);
  }
  return changed;
}
