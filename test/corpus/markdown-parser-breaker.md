# Markdown Parser Stress Test

Quote...


> This file is intentionally `packed with edge ccs` iow fecases to probe how a Markdown parser `handles` ambiguous syntax.
> - List is here
> - adkfjoei
> Hier geht es weiter


> 


> Quote...



> - Was geht
> - Hier ist eine List die voll ab geht
> - Lache


> - ab


```markdown
// Code hier eingeben...
```

---

## 1) Heading / setext ambiguity

***Heading one*** =***=***=

Heading two

1. **Was** geht abbbbb

```python
// Code hierngeben...
```

```
// Enter code here...
```

Was

```DQL
// Code hier eingeben...
```


```markdown
// Code hier eingeben...
```

__________________________

| Spalte 3 | Spalte 1 | Spalte 2 |
| --- | --- | --- |
| Inhalt 6 | Inhalt 4 | ***~~Inhalt~~*** 5 |
|   |   |   |
| Inhalt 3 | Inhalt 1 | Inhalt 2 |


> [Google](https://www.google.com)

| Column 1 | Column 2 | Column 3 | Column 4 |
| --- | --- | --- | --- |
| Content 1 | Content 2 | Content 3 |   |
| Content 4 | Content 5 | Content 6 |   |

---

# Heading with trailing hashes ####wdw

### Heading with # inside text ### and more

## 2) Unclosed emphasis and nested punctuation

*This is italic with **nested ~~bold~~** inside.*

**This is bold with *nested italic* and *underscores* mixed in.**

*This is underlined-ish text with **bold** and *italic* inside.*

- ***Triple******emphasis***

- [ ] wfwfwf
- [ ] 
- [ ] dwdwdwd

****Quadruple emphasis****

~~Strikethrough~~ and ~single tilde~

`code with asterisks and underscores inside`

```
code fence with ` and * and _ and # and >
```

## 3) Lists, nesting, and blank lines

- item 1subitem 1sub-subitem

-

-

- deeper

item 2

-

-

1. first
2. second
  1. nested numbered
  2. nested numbered again

```markdown
// Code hier eingeben...
```

- list item with a blank line

continuation paragraph

> Zitat...

efwf

| Spalte 1 | Spalte 2 | Spalte 3 |
| --- | --- | --- |
| Inhalt 1 | Inhalt 2 | Inhalt 3 |
| Inhalt 4 | Inhalt 5 | Inhalt 6 |

wfwfw

```markdown
// Code hier eingeben...
```

- list item containing a blockquote

> quoted line
> second quoted line

- list item containing code fefe

```
  code block inside a list item
```

## 4) Blockquotes and nested markdown

> Quote heading nested quote> more nesting
> - list inside quote
> - another item
> `code inline in quote`

> This line ends with two spaces
> This is a hard line break in a quote.

## 5) HTML and raw text traps

<div> <span>raw HTML block</span> </div>

<script>alert("XSS")</script>

<!-- comment with markdown-like text: [link](https://example.com) -->

<a href="https://example.com" title="test">link</a>

<http://example.com>

<mailto:test@example.com>

## 6) Links, images, and reference definitions

[inline link](https://example.com/path_(with_parens))

[link with title](https://example.com "title text")

![image alt text](https://example.com/image.png)

![image with title](https://example.com/image.png "a title")

[reference link][ref1]

[ref1]: https://example.com/reference

[case-insensitive reference][REF1]

[autolink]: <https://example.com>

[link with nested [brackets]](https://example.com)

[multiple links in one paragraph](https://example.com/one) and [second link](https://example.com/two) and [third link](https://example.com/three)

[link with escaped \(parens\)](https://example.com/test_(escaped))

[link containing ] bracket in text](https://example.com/with_%5D_bracket)

[link with query ?a=1&b=2](https://example.com/?a=1&b=2)

[link with fragment #section](https://example.com/page#section)

[link with reference text and trailing punctuation](https://example.com/punct).

[broken link](https://example.com "unterminated title)

[empty label][]

[]: https://example.com/empty

## 7) Tables with malformed cells

| Name | Value |
| --- | --- |
| a | 1 |
| b | 2 |
| c | 3 |

| Broken | Table | Spalte 3 | Spalte 4 | Spalte 5 | Spalte 6 | Spalte 7 | Spalte 8 | Spalte 9 | Spalte 10 | Spalte 11 | Spalte 12 | Spalte 13 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| only one separator row |   |   |   |   |   |   |   |   |   |   | wdwdwdw |

| a | b | c |
| --- | --- | --- |
| 1 | 2 | 3 | 4 |
| x | y |

## 8) Escapes and weird punctuation

\*literal asterisks*\*

\*literal underscores\*

\\ backslash escapes \

\`code span\`

\[not a link\](still not a link)

\# not a heading

\<not an HTML tag\>

A line with \| pipes \| and \*stars \* and \*underscores \*.

A line with backslash at end of line: \

## 9) Hard line breaks and whitespace edge cases

This line forces a break.

This line has trailing spaces:

This line is followed by a blank line.

## 10) Literal blocks and code fences

indented code block still code and more

```markdown

# This is a fenced code block

- list item inside fence

> blockquote inside fence

```

A fence with more tildes than usual

```markdown
nested fence example:
```

inside backtick fence

```

```

## 11) Mixed ambiguity

- item
  - nested italic ** nested bold

> nested quote

```
  nested code
```

1. numbered item with parenthesis syntax
2. another item

> - quote item 1
> - quote item 2
> - nested quote subitem

#This is not a heading because no space before text?

This is [a link with a title](https://example.com "oops) and more text.

A paragraph containing `code` and *emphasis* and [link](https://example.com) and > blockquote markers.

## 12) Unicode and tricky characters

é, ö, ü, ß, ñ, ç, 你好, 🌍

— em dash —

– en dash –

… ellipsis

a/b/c with / slash and \ backslash

😀 emoji with * emphasis and [link](https://example.com)

## 13) Reference-like text that may be misparsed

[foo]: https://example.com/def

[foo]

[foo][]

[foo][bar]

[bar]: https://example.com/bar

## 14) Empty and malformed constructs

[]

[ ]

()

(https://example.com)

<>

<a>

--

---

---

====

---

---

## 15) Final probe

Paragraph before list:

- one
- two

Paragraph after list without blank line is still part of the list in some parsers.

Quote marker in the middle of text > and then more text.

This is a long paragraph with a literal backslash at the end of line: \ Next line should maybe continue or not depending on parser rules.

This line contains an unmatched Markdown delimiter: **bold without closing

A paragraph with raw HTML <div class="x">nested <em>markup</em></div> should test HTML handling.

This is a sentence with "quotes" and 'single quotes' and (parentheses) and [brackets].

End of file.

```

```
