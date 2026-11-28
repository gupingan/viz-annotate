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
