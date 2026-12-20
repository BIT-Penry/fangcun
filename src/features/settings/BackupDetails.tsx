import { useEffect, useRef } from "react";
import type { SelectedBackup } from "./BackupService";

export function BackupCoverage({ restoring = false }: { restoring?: boolean }) {
  return <dl className="preferences-coverage">
    <dt>{restoring ? "将替换" : "备份包含"}</dt>
    <dd>书签、提示词、技能及资源、单词本、今日状态记录、简报缓存、主题和浏览器偏好。</dd>
    <dt>{restoring ? "保持不变" : "不包含"}</dt>
    <dd>AI 服务配置与 API Key、翻译背景、划词与快捷键设置、查词缓存、识别历史、论文订阅及缓存、自建色板、额度提醒设置与公告记录、工具置顶和首页布局偏好。</dd>
  </dl>;
}

export function RestoreDialog({ backup, busy, onCancel, onConfirm }: {
  backup: SelectedBackup;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} className="preferences-restore" aria-labelledby="restore-heading" aria-describedby="restore-summary"
      onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}>
      <h2 id="restore-heading">用这份备份替换当前资料？</h2>
      <dl id="restore-summary" className="preferences-coverage">
        <dt>备份文件</dt><dd>{backup.name}</dd>
        <dt>创建时间</dt><dd><time dateTime={backup.manifest.createdAt}>{new Date(backup.manifest.createdAt).toLocaleString("zh-CN")}</time>（本机时间）</dd>
        <dt>方寸版本</dt><dd>{backup.manifest.appVersion}</dd>
      </dl>
      <BackupCoverage restoring />
      <p>方寸会先保存当前数据库的安全副本，完成数据库校验后再替换并重新载入。</p>
      <footer className="preferences-actions">
        <button type="button" disabled={busy} className="button-secondary" onClick={onCancel}>取消</button>
        <button type="button" disabled={busy} className="button-danger" onClick={onConfirm}>{busy ? "正在恢复…" : "确认恢复"}</button>
      </footer>
    </dialog>
  );
}
