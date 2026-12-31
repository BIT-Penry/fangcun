import { useState, type ReactNode, Fragment } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Pin, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { UnreadDot, useUnreadCount } from "../resetAlerts/ResetAlerts";
import { readPins } from "../tools/pins";
import { TOOLS } from "../tools/toolCatalog";
import "./layout.css";

const names = {
  resets: "额度重置提醒",
  pinned: "置顶工具",
  recent: "最近更改",
  panels: "简报、论文与状态",
};
type Block = keyof typeof names;
const defaults = Object.keys(names) as Block[];
const orderKey = "fangcun:home:order";

function readOrder(): Block[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(orderKey) ?? "[]");
    if (Array.isArray(saved)) {
      const valid = saved.filter((id): id is Block => defaults.includes(id));
      return [...new Set([...valid, ...defaults])];
    }
  } catch { /* Use the default order when preferences are unavailable. */ }
  return defaults;
}

export function HomeLayout({ editing, choices, blocks }: {
  editing: boolean;
  choices: ReactNode;
  blocks: Record<Block, ReactNode>;
}) {
  const [order, setOrder] = useState(readOrder);
  const [feedback, setFeedback] = useState("");
  const change = (next: Block[], message: string) => {
    setOrder(next);
    try {
      localStorage.setItem(orderKey, JSON.stringify(next));
      setFeedback(message);
    } catch {
      setFeedback("未能保存顺序，本次调整仅在当前页面有效");
    }
  };
  const move = (id: Block, to: number) => {
    const next = order.filter(item => item !== id);
    next.splice(to, 0, id);
    change(next, names[id] + "已移至第 " + (to + 1) + " 位");
  };

  return <>
    {editing && <section id="home-options" className="layout-controls" aria-label="首页布局">
      <div>
        <h2>模块顺序</h2>
        <ol>
          {order.map((id, i) => <li key={id}>
            <span>{names[id]}</span>
            <button type="button" aria-label={"上移" + names[id]} aria-disabled={i === 0}
              onClick={() => i > 0 && move(id, i - 1)}><ArrowUp size={16} /></button>
            <button type="button" aria-label={"下移" + names[id]} aria-disabled={i === order.length - 1}
              onClick={() => i < order.length - 1 && move(id, i + 1)}><ArrowDown size={16} /></button>
          </li>)}
        </ol>
        <div className="layout-feedback">
          <button type="button" onClick={() => change(defaults, "已恢复默认顺序")}><RotateCcw size={14} />恢复默认顺序</button>
          <span role="status">{feedback}</span>
        </div>
      </div>
      <div><h2>显示与刷新</h2>{choices}</div>
    </section>}
    {order.map(id => <Fragment key={id}>{blocks[id]}</Fragment>)}
  </>;
}

export function PinnedTools() {
  const [pins] = useState(readPins);
  const unread = useUnreadCount();
  if (pins.length === 0) return null;
  return <nav aria-label="置顶工具" className="home-pins">
    <span><Pin size={15} aria-hidden="true" />置顶工具</span>
    {pins.slice(0, 4).map(id => {
      const tool = TOOLS.find(tool => tool.id === id)!;
      return <Link key={id} to={"/tools/" + id}>
        <img width={26} height={26} alt="" src={"/tool-art/" + id + ".svg"} />{tool.name}{id === "reset-alerts" && <UnreadDot count={unread} />}
      </Link>;
    })}
    <Link to="/tools#pinned">
      {pins.length > 4 ? `全部置顶（${pins.length}）` : "工具箱"}<ChevronRight size={14} aria-hidden="true" />
    </Link>
  </nav>;
}
