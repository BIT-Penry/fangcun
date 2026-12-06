// Older saved answers may put both languages on one list-item line.
// Only adjust example sections; leave definitions, formulas and stored Markdown intact.
export function separateDictionaryExamples(text: string): string {
  let examples = false;
  return text.split("\n").map((line) => {
    if (/^#{1,6}\s/.test(line)) examples = /例句/.test(line);
    if (!examples) return line;
    return line.replace(/([.!?]["”]?\*{0,2})[ \t]+(?=(?:\*\*)?[\p{Script=Han}])/u, "$1  \n  ");
  }).join("\n");
}
