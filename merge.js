'use strict';
// 歌詞の文字の扱い。iff 本体の src/Lyrics.cpp と同じ決まり（変えたら両方に入れる）。
// - 整えた形: 改行は LF、行末の空白とタブを取り、末尾の空行を取る。比べる・マージするのは、いつもこの形
// - lyric.md: 空でない行の末尾に空白 2 つ、最後に改行 1 つ。空の歌詞は空のファイル
// - マージ: 行ごとの 3-way。両方が同じ所を違うように変えたら、両方の行を（GitHub 側 → 手元の順に）残す

const lyrics = (() => {
  const split = (text) => (text === '' ? [] : text.split('\n'));
  const same = (x, y) => x.length === y.length && x.every((line, i) => line === y[i]);

  function canonical(text) {
    const lines = split(text.replace(/\r\n?/g, '\n')).map((line) => line.replace(/[ \t]+$/, ''));
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }

  const toFile = (text) => (text === '' ? '' : split(text).map((line) => (line ? `${line}  ` : '')).join('\n') + '\n');

  // 打っている途中の末尾の改行（整えると消える分）
  function tail(text) {
    const m = text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/, '').match(/\n+$/);
    return m ? m[0] : '';
  }

  // a の各行が対応する b の行（最長共通部分列）。対応しなければ -1
  function match(a, b) {
    const n = a.length, m = b.length;
    const length = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        length[i][j] = a[i] === b[j] ? length[i + 1][j + 1] + 1 : Math.max(length[i + 1][j], length[i][j + 1]);
    const result = new Array(n).fill(-1);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { result[i] = j; i++; j++; }
      else if (length[i + 1][j] >= length[i][j + 1]) i++;
      else j++;
    }
    return result;
  }

  function merge(base, local, remote) {
    if (local === remote || remote === base) return local;
    if (local === base) return remote;
    const o = split(base), a = split(local), b = split(remote);
    const toA = match(o, a), toB = match(o, b);
    const out = [];
    let i = 0, ia = 0, ib = 0;
    for (;;) {
      let k = i;
      while (k < o.length && !(toA[k] >= 0 && toB[k] >= 0)) k++;
      const endA = k < o.length ? toA[k] : a.length, endB = k < o.length ? toB[k] : b.length;
      const chunkO = o.slice(i, k), chunkA = a.slice(ia, endA), chunkB = b.slice(ib, endB);
      if (same(chunkA, chunkO)) out.push(...chunkB);
      else if (same(chunkB, chunkO) || same(chunkA, chunkB)) out.push(...chunkA);
      else out.push(...chunkB, ...chunkA);
      if (k === o.length) break;
      out.push(o[k]);
      i = k + 1; ia = endA + 1; ib = endB + 1;
    }
    return canonical(out.join('\n'));
  }

  return { canonical, toFile, tail, merge };
})();

if (typeof module !== 'undefined') module.exports = lyrics;
