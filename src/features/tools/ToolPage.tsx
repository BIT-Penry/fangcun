import { confirmAction } from "../../shared/confirmAction";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { TOOLS, type ToolId } from "./toolCatalog";
import "./tools.css";

export function ToolPage({ id, note, actions, children }: { id: ToolId; note?: string; actions?: ReactNode; children: ReactNode }) {
  const navigate = useNavigate();
  const tool = TOOLS.find((item) => item.id === id)!;
  return (
    <section className="utility-page">
      <Link className="utility-return" to="/tools" onClick={async (event) => {
        if (event.defaultPrevented || !event.currentTarget.parentElement?.querySelector('[data-unsaved="true"]')) return;
        event.preventDefault();
        if (await confirmAction("当前内容尚未保存，确定放弃更改并离开？")) navigate("/tools");
      }}><ArrowLeft size={15} aria-hidden="true" />返回工具箱</Link>
      <header className="utility-heading">
        <img width={50} height={50} src={`/tool-art/${id}.svg`} alt="" />
        <div><h1>{tool.name}</h1>{note && <p>{note}</p>}</div>
        {actions}
      </header>
      {children}
    </section>
  );
}
