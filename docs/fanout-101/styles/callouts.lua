-- Pandoc Lua filter: convert callout divs to LaTeX environments,
-- handle cover/TOC page styling, and ensure unnumbered chapters set marks.

-- Add line break after images to prevent captions wrapping beside them
function Image(el)
  return {el, pandoc.RawInline('latex', '\\par\\medskip')}
end

-- Set marks for unnumbered chapters (\chapter* doesn't set marks automatically)
function Header(el)
  if el.level == 1 and el.classes:includes("unnumbered") then
    local title = pandoc.utils.stringify(el.content)
    -- Skip Contents header (it's in frontmatter)
    if title ~= "Contents" then
      local mark = pandoc.RawBlock('latex', '\\markboth{' .. title .. '}{}')
      return {el, mark}
    end
  end
  return el
end

function Div(el)
  -- Map CSS classes to LaTeX environments
  local class_to_env = {
    ["callout-insight"] = "calloutinsight",
    ["callout-tip"] = "callouttip",
    ["callout-warning"] = "calloutwarning",
    ["callout-rule"] = "calloutrule",
    ["callout-example"] = "calloutexample"
  }

  for class, env in pairs(class_to_env) do
    if el.classes:includes(class) then
      local begin_env = pandoc.RawBlock('latex', '\\begin{' .. env .. '}')
      local end_env = pandoc.RawBlock('latex', '\\end{' .. env .. '}')
      local blocks = pandoc.List({begin_env})
      blocks:extend(el.content)
      blocks:insert(end_env)
      return blocks
    end
  end

  -- Cover page: empty page style, reset counter, centered content
  if el.classes:includes("cover-page") then
    local blocks = pandoc.List({})
    blocks:insert(pandoc.RawBlock('latex', '\\pagestyle{empty}'))
    blocks:insert(pandoc.RawBlock('latex', '\\setcounter{page}{0}'))
    blocks:insert(pandoc.RawBlock('latex', '\\begin{center}'))
    blocks:insert(pandoc.RawBlock('latex', '\\vspace*{-1in}'))
    blocks:extend(el.content)
    blocks:insert(pandoc.RawBlock('latex', '\\end{center}'))
    blocks:insert(pandoc.RawBlock('latex', '\\clearpage'))
    return blocks
  end

  -- Title page: empty page style, centered content from div, clearpage after
  if el.classes:includes("title-page") then
    local blocks = pandoc.List({})
    blocks:insert(pandoc.RawBlock('latex', '\\thispagestyle{empty}'))
    blocks:insert(pandoc.RawBlock('latex', '\\begin{center}'))
    blocks:insert(pandoc.RawBlock('latex', '\\vspace*{1.5in}'))
    blocks:extend(el.content)
    blocks:insert(pandoc.RawBlock('latex', '\\end{center}'))
    blocks:insert(pandoc.RawBlock('latex', '\\clearpage'))
    return blocks
  end

  -- Copyright page: small font on its own page, content from div, clearpage after
  if el.classes:includes("copyright-page") then
    local blocks = pandoc.List({})
    blocks:insert(pandoc.RawBlock('latex', '\\thispagestyle{empty}'))
    blocks:insert(pandoc.RawBlock('latex', '\\vspace*{4in}'))
    blocks:insert(pandoc.RawBlock('latex', '\\small'))
    blocks:extend(el.content)
    blocks:insert(pandoc.RawBlock('latex', '\\normalsize'))
    -- Build stamp: sits directly under "First Edition", in the same register as
    -- the impression line above it. Legible to anyone who looks at the copyright
    -- page, invisible to anyone who doesn't.
    -- \buildstamp is defined in template.tex from the -V buildstamp variable.
    blocks:insert(pandoc.RawBlock('latex',
      '\\vspace{0.6\\baselineskip}\\par\\footnotesize\\textcolor{black!65}{Impression \\buildstamp}\\normalsize'))
    blocks:insert(pandoc.RawBlock('latex', '\\clearpage'))
    return blocks
  end

  -- TOC page: empty page style, then enter mainmatter with fancy headers
  if el.classes:includes("toc-page") then
    local blocks = pandoc.List({})
    blocks:extend(el.content)
    blocks:insert(pandoc.RawBlock('latex', '\\thispagestyle{empty}'))
    blocks:insert(pandoc.RawBlock('latex', '\\clearpage'))
    blocks:insert(pandoc.RawBlock('latex', '\\mainmatter'))
    blocks:insert(pandoc.RawBlock('latex', '\\pagestyle{fancy}'))
    return blocks
  end

  return el
end
