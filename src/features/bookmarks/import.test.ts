import { describe, expect, it } from "vitest";
import { parseBookmarkHtml } from "./import";

describe("parseBookmarkHtml", () => {
  it("keeps external HTML resources inert and ignores icon URLs during preview", () => {
    const preview = parseBookmarkHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1><html><head>
      <link rel="stylesheet" href="https://assets.example/style.css"></head><body>
      <iframe src="https://assets.example/frame"></iframe>
      <DL><DT><H3>阅读 &amp; 写作</H3><DL>
        <DT><A ICON_URI="https://assets.example/icon.png" HREF="https://example.com/notes"><img src="https://assets.example/photo">笔记</A>
      </DL></DL></body></html>`);
    expect(preview.bookmarks).toEqual([{
      url: "https://example.com/notes", normalizedUrl: "https://example.com/notes",
      title: "笔记", folderPath: ["阅读 & 写作"],
    }]);
    expect(document.querySelector('[src*="assets.example"], [href*="assets.example"]')).toBeNull();
  });

  it("preserves nested folder paths and ignores unsupported links", () => {
    const preview = parseBookmarkHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><H3>研究</H3>
        <DL><p>
          <DT><H3>论文</H3>
          <DL><p>
            <DT><A HREF="https://Example.com:443/paper#intro">论文主页</A>
            <DT><A HREF="ftp://example.com/file">旧文件</A>
          </DL><p>
        </DL><p>
      </DL><p>`);

    expect(preview.bookmarks).toEqual([{
      url: "https://Example.com:443/paper#intro",
      normalizedUrl: "https://example.com/paper",
      title: "论文主页",
      folderPath: ["研究", "论文"],
    }]);
    expect(preview.folderPaths).toEqual([["研究"], ["研究", "论文"]]);
    expect(preview.invalidCount).toBe(1);
    expect(preview.existingCount).toBe(0);
  });

  it("deduplicates normalized URLs inside one file", () => {
    const preview = parseBookmarkHtml(`<DL><p>
      <DT><A HREF="https://example.com">Example</A>
      <DT><A HREF="https://EXAMPLE.com:443/#section">Example duplicate</A>
    </DL><p>`);
    expect(preview.bookmarks).toHaveLength(1);
    expect(preview.duplicateInFileCount).toBe(1);
  });

  it("忽略空目录、只含无效链接和仅含文件内重复网址的路径", () => {
    const preview = parseBookmarkHtml(`<DL>
      <DT><H3>空目录</H3><DL><DT><H3>空子目录</H3><DL></DL></DL>
      <DT><H3>资料</H3><DD>说明<DL><DT><A HREF="https://example.org/docs">课程</A></DL>
      <DT><H3>无效</H3><DL><DT><A HREF="ftp://example.org">旧文件</A></DL>
      <DT><H3>重复</H3><DL><DT><A HREF="https://example.org/docs#ref">副本</A></DL>
    </DL>`);
    expect(preview.folderPaths).toEqual([["资料"]]);
    expect(preview.invalidCount).toBe(1);
    expect(preview.duplicateInFileCount).toBe(1);
  });

  it("按完整路径合并同名文件夹，保留上级、不同父目录和名称中的分隔符", () => {
    const preview = parseBookmarkHtml(`<DL>
      <DT><H3>Docs</H3><DL><DT><H3>论文</H3><DL><DT><A HREF="https://example.org/a">甲</A></DL></DL>
      <DT><H3> docs </H3><DL><DT><H3>论文</H3><DL><DT><A HREF="https://example.org/b">乙</A></DL></DL>
      <DT><H3>参考</H3><DL><DT><H3>论文</H3><DL><DT><A HREF="https://example.org/c">丙</A></DL></DL>
      <DT><H3>Docs/论文</H3><DL><DT><A HREF="https://example.org/d">丁</A></DL>
    </DL>`);
    expect(preview.folderPaths).toEqual([["Docs"], ["Docs", "论文"], ["参考"], ["参考", "论文"], ["Docs/论文"]]);
    expect(preview.bookmarks.map(item => item.folderPath)).toEqual([
      ["Docs", "论文"], ["docs", "论文"], ["参考", "论文"], ["Docs/论文"],
    ]);
  });

  it.each([
    ["<H3></H3>", []],
    ["<H3>  </H3><DD>说明", []],
    ["<H3>论文</H3><DD>说明", ["论文"]],
    ["<H3>论文</H3></DT><DD>说明</DD>", ["论文"]],
    ["<H3>论文</H3></DT>", ["论文"]],
  ] as const)("preserves links inside browser folder markup %s", (heading, extra) => {
    const preview = parseBookmarkHtml(`<DL><p>
      <DT><A HREF="https://example.com/home">首页</A>
      <DT><H3>研究</H3><DL><p>
        <DT>${heading}<DL><p>
          <DT><A HREF="https://example.com/paper">论文页</A>
          <DT><A HREF="https://example.com/paper#intro">重复</A>
          <DT><A HREF="ftp://example.com/file">无效</A>
        </DL><p>
        <DT><A HREF="https://example.com/notes">笔记</A>
      </DL><p>
    </DL>`);
    expect(preview.bookmarks.map(({ title, folderPath }) => [title, folderPath])).toEqual([
      ["首页", []], ["论文页", ["研究", ...extra]], ["笔记", ["研究"]],
    ]);
    expect(preview.folderPaths).toEqual(extra.length ? [["研究"], ["研究", ...extra]] : [["研究"]]);
    expect(preview.duplicateInFileCount).toBe(1);
    expect(preview.invalidCount).toBe(1);
  });

  it("does not treat a link in a folder note as a bookmark or leak the folder to a sibling list", () => {
    const result = parseBookmarkHtml(`<DL><DT><H3>资料</H3><DD>说明 <a href="https://note.example/">来源</a>
      <DL><DT><A HREF="https://example.com/in">内</A></DL></DD>
      <DL><DT><A HREF="https://example.com/out">外</A></DL></DL>`);
    expect(result.bookmarks.map(({ title, folderPath }) => [title, folderPath])).toEqual([
      ["内", ["资料"]], ["外", []],
    ]);
  });

  it("rejects files without a bookmark list", () => {
    expect(() => parseBookmarkHtml("<html><body>not bookmarks</body></html>"))
      .toThrow("没有找到浏览器书签列表");
  });
});
