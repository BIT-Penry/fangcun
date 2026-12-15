import { useState } from "react";
import { seriesName } from "./palette";

const scores = [
  [56, 69, 78, 85, 91, 95], [48, 57, 65, 74, 79, 82],
  [39, 49, 60, 66, 70, 74], [31, 41, 48, 55, 61, 65],
  [23, 32, 40, 49, 51, 57], [18, 26, 34, 41, 45, 48],
  [11, 20, 26, 32, 37, 40], [5, 13, 18, 24, 28, 32],
];
const dashes = ["", "10 5", "4 4", "12 5 2 5", "6 3", "14 6", "2 5", "7 3 2 3"];

export function SchemeThumbnail({ colors }: { colors: string[] }) {
  return <svg aria-hidden="true" viewBox="0 0 184 62">
    {colors.map((color, i) => <polyline key={i} stroke={color} strokeWidth={i ? 2 : 3} fill="none"
      points={scores[i].map((score, j) => (j * 34 + 7) + "," + (59 - score * 0.56)).join(" ")} />)}
  </svg>;
}

function Marker({ index, x, y }: { index: number; x: number; y: number }) {
  return <g transform={`translate(${x} ${y})`} stroke="white" strokeWidth="1.5">
    {[<circle r="6" />, <rect x="-5" y="-5" width="10" height="10" />,
      <path d="M0 -7L7 5H-7Z" />, <path d="M0 -7L7 0L0 7L-7 0Z" />][index % 4]}
  </g>;
}

function Chart({ bars, colors }: { bars: boolean; colors: string[] }) {
  const x = (i: number) => bars ? 120 + 99 * i : 74 + 118 * i;
  const y = (n: number) => 337 - n * 2.48;
  const width = 80 / colors.length;
  const columns = Math.min(4, colors.length);
  return <svg viewBox="0 0 700 402" role="img" aria-label={bars ? "准确率柱状图" : "准确率折线图"}>
    {Array.from({ length: 6 }, (_, i) => <g key={i}>
      <path d={`M74 ${y(i * 20)}H666`} stroke="#dddeda" />
      <text x="62" y={y(i * 20) + 6} textAnchor="end">{i * 20}</text>
      <text x={x(i)} y="364">{i * 10}</text>
    </g>)}
    <path d="M74 85V337H666" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <text transform="translate(20 213) rotate(-90)">准确率 (%)</text>
    <text x="374" y="395">训练轮次</text>
    {colors.map((c, i) => <g key={i} fill={c}>
      <g transform={`translate(${(700 - columns * 171) / 2 + i % columns * 171} ${25 + Math.floor(i / columns) * 34})`}>
        {bars ? <rect x="15" y="-9" width="18" height="18" /> :
          <><path d="M0 0h44" stroke={c} strokeWidth="3" strokeDasharray={dashes[i]} /><Marker x={22} y={0} index={i} /></>}
        <text x="53" y="7" textAnchor="start">{seriesName(i)}</text>
      </g>
      {!bars && <polyline fill="none" stroke={c} strokeWidth={i ? 3 : 4} strokeDasharray={dashes[i]}
        points={scores[i].map((v, j) => x(j) + "," + y(v)).join(" ")} />}
      {scores[i].map((v, j) => bars ?
        <rect key={j} x={x(j) - 40 + width * i} y={y(v)} width={width - 2} height={337 - y(v)} /> :
        <Marker key={j} index={i} x={x(j)} y={y(v)} />)}
    </g>)}
  </svg>;
}

export function PalettePreview({ colors }: { colors: string[] }) {
  const [kind, setKind] = useState("折线图");
  const [gray, setGray] = useState(false);
  return <>
    <header className="palette-row">
      <div className="view-toggle" role="group" data-tour="palette-chart" aria-label="图表类型">
        {["折线图", "柱状图", "表格"].map(item =>
          <button key={item} aria-pressed={kind === item} className={item === kind ? "active" : ""}
            onClick={() => setKind(item)}>{item}</button>)}
      </div>
      <label className="palette-gray"><input type="checkbox" checked={gray} onChange={e => setGray(e.target.checked)} />灰度预览</label>
    </header>
    <div className={gray ? "palette-paper grayscale" : "palette-paper"}>
      {kind === "表格" ? <table>
        <caption>不同训练轮次下的准确率（%）</caption>
        <thead><tr><th>方法</th>{[10, 20, 30, 40, 50].map(n => <th key={n}>{n}</th>)}</tr></thead>
        <tbody>{colors.map((c, i) => <tr key={i} style={i ? undefined : { background: c + "18" }}>
          <th scope="row"><i style={{ background: c }} />{seriesName(i)}</th>
          {scores[i].slice(1).map((n, j) => <td key={j}>{n.toFixed(1)}</td>)}
        </tr>)}</tbody>
      </table> : <Chart bars={kind === "柱状图"} colors={colors} />}
      <div className="palette-strip">{colors.map((c, i) => <span key={i} style={{ background: c }} />)}</div>
    </div>
  </>;
}
