// Run with Node 22.13+ and `vitest bench --run src/features/search/GlobalSearch.bench.jsx`.
// Measures input-to-DOM latency, including debounce and repository SQL, excluding IPC and paint.
// Optionally put a previous GlobalSearch.tsx next to this file as GlobalSearch.baseline.tsx
// to alternate both versions in one process against the same database.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { bench } from "vitest";
import { BrowserPreferenceProvider } from "../../app/browser/BrowserPreferenceProvider";
import { BookmarksProvider } from "../bookmarks/BookmarksContext";
import { BookmarksRepository } from "../bookmarks/BookmarksRepository";
import { PromptsProvider } from "../prompts/PromptsContext";
import { PromptsRepository } from "../prompts/PromptsRepository";
import { SkillsProvider } from "../skills/SkillsContext";
import { SkillsRepository } from "../skills/SkillsRepository";
import { GlobalSearch } from "./GlobalSearch";

const [Baseline] = Object.values(import.meta.glob("./GlobalSearch.baseline.*", { eager: true, import: "GlobalSearch" }));

function populate(db) {
  for (const migration of ["0002_bookmarks", "0003_bookmark_metadata", "0004_prompts", "0007_skills", "0014_bookmark_pins"]) {
    db.exec(readFileSync(`src-tauri/migrations/${migration}.sql`, "utf8"));
  }
  db.exec(`
    CREATE TEMP TABLE samples AS
    WITH RECURSIVE ids(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM ids WHERE i < 5000)
    SELECT i, 'https://example.org/' || i AS url,
      (CASE WHEN i <= 5 THEN '二维码' WHEN i <= 10 THEN '备份' WHEN i <= 15 THEN 'PyTorch' ELSE '参考资料' END) || i AS title
    FROM ids;
    INSERT INTO bookmarks (id, url, normalized_url, title, created_at, updated_at) SELECT i, url, url, title, i, i FROM samples;
    INSERT INTO prompts (id, title, content, created_at, updated_at) SELECT i, title, 'Prompt ' || i, i, i FROM samples;
    INSERT INTO skills (id, name, content, created_at, updated_at) SELECT i, title, 'Skill ' || i, i, i FROM samples;
  `);
  return {
    async select(sql, params) {
      return db.prepare(sql).all(Object.fromEntries(params.map((value, i) => ["$" + (i + 1), value])));
    },
  };
}

async function measure(Search, port, query, expected) {
  const { container, unmount } = render(
    <MemoryRouter>
      <BookmarksProvider repository={new BookmarksRepository(port)}>
        <PromptsProvider repository={new PromptsRepository(port)}>
          <SkillsProvider repository={new SkillsRepository(port)}>
            <BrowserPreferenceProvider initialPreference="system">
              <Search open onClose={() => {}} />
            </BrowserPreferenceProvider>
          </SkillsProvider>
        </PromptsProvider>
      </BookmarksProvider>
    </MemoryRouter>,
  );
  try {
    const input = container.querySelector("input");
    let first;
    const start = performance.now();
    fireEvent.change(input, { target: { value: query } });
    return await waitFor(() => {
      const count = container.querySelectorAll(".search-result").length;
      const elapsed = performance.now() - start;
      if (count) first ??= elapsed;
      if (count !== expected) throw new Error(`Expected ${expected} results for ${query}, received ${count}`);
      return { first, all: elapsed };
    }, { container });
  } finally {
    unmount();
  }
}

function percentiles(values) {
  const sorted = values.sort((a, b) => a - b);
  return [0.5, 0.95].map((q) => Number(sorted[Math.ceil(q * sorted.length) - 1].toFixed(2)));
}

bench("global search, 3 × 5000 local records", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    const port = populate(db);
    for (const [query, count] of [["二维码", 16], ["备份", 16], ["PyTorch", 15]]) {
      const variants = [{ name: "current", Search: GlobalSearch, samples: [] }];
      if (Baseline) variants.push({ name: "baseline", Search: Baseline, samples: [] });
      for (let i = 0; i < 22; i++) {
        variants.reverse();
        for (const { Search, samples } of variants) {
          const result = await measure(Search, port, query, count);
          if (i >= 2) samples.push(result);
        }
      }
      for (const { name, samples } of variants) {
        console.log(name, query, "n=20, p50/p95 (ms)", JSON.stringify({
          first: percentiles(samples.map((s) => s.first)),
          all: percentiles(samples.map((s) => s.all)),
        }));
      }
    }
  } finally {
    db.close();
  }
}, { time: 0, iterations: 1, warmupTime: 0, warmupIterations: 0 });
