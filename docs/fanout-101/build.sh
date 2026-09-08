#!/usr/bin/env bash
# Build docs/fanout-101/book.pdf from the Markdown chapters.
#
# Requires: pandoc, XeLaTeX (mactex-no-gui), and mmdc (@mermaid-js/mermaid-cli).
# XeLaTeX cannot render mermaid, so diagrams are pre-rendered from the committed
# .mmd sources; the .png is the build artifact and the .mmd is the editable one.
set -euo pipefail

export PATH="/Library/TeX/texbin:$PATH"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
book="$root/docs/fanout-101"

# 1. Re-render diagrams. Every PNG must come out wider than tall: the LaTeX
#    template caps image height at 38% of the text block, so vertical strips
#    get squashed. flowchart LR, never TD.
for mmd in "$book"/diagrams/*.mmd; do
  png="${mmd%.mmd}.png"
  if [ ! -f "$png" ] || [ "$mmd" -nt "$png" ]; then
    mmdc -i "$mmd" -o "$png" -b white -s 2 \
         -c "$book/diagrams/mermaid-config.json" --quiet
  fi
done

# 2. Concatenate. The awk form inserts a blank line between files, which pandoc
#    requires before a `# Heading` — without it the heading merges into the
#    previous file's last paragraph and vanishes from the body and the TOC.
#    The [0-9]* glob excludes README.md and book.md; globbing *.md would feed
#    book.md into itself.
awk 'FNR==1 && NR>1 {print ""} 1' "$book"/[0-9]*.md > "$book/book.md"

# 3. Render.
pandoc "$book/book.md" \
  -o "$book/book.pdf" \
  --pdf-engine=xelatex \
  --template="$book/styles/template.tex" \
  --lua-filter="$book/styles/callouts.lua" \
  --resource-path="$book" \
  -V graphicspath="$book" \
  -V buildstamp="$(date '+%Y%m%d.%H%M')" \
  --top-level-division=chapter

echo "built $book/book.pdf"
