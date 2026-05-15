# SQL Inliner
### !!!This extension is fully vibecoded, it only tested more or less with golang and sqruff. Use with care

SQL Inliner highlights SQL embedded inside other source files, adds parser-backed SQL semantic coloring inside matched regions, and can format the matched SQL without touching the surrounding code.

## Features

The default configuration recognizes:

- JavaScript and TypeScript tagged templates like `sql\`select * from users\``.
- JavaScript and TypeScript strings marked with `/* sql */`.
- Python triple-quoted strings preceded by `# sql`.

Use the command palette or editor context menu:

- `SQL Inliner: Format SQL at Cursor`
- `SQL Inliner: Format All SQL in Document`

## Configuration

### Matching SQL

`sqlinliner.patterns` is an array of regex matchers. Each matcher highlights and formats one capture group.

Default configuration:

```json
{
  "sqlinliner.enabled": true,
  "sqlinliner.languages": [
    "go",
    "python",
    "typescript",
    "typescriptreact",
    "javascript",
    "javascriptreact"
  ],
  "sqlinliner.patterns": [
    {
      "name": "go const Query raw string",
      "regex": "\\bconst\\s+\\w*Query\\s*=\\s*`([\\s\\S]*?)`",
      "captureGroup": 1
    },
    {
      "name": "sql tagged template",
      "regex": "\\bsql\\s*`([\\s\\S]*?)`",
      "captureGroup": 1
    },
    {
      "name": "comment marked template",
      "regex": "/\\*\\s*sql\\s*\\*/\\s*`([\\s\\S]*?)`",
      "captureGroup": 1
    },
    {
      "name": "comment marked string",
      "regex": "/\\*\\s*sql\\s*\\*/\\s*([\"'])([\\s\\S]*?)\\1",
      "captureGroup": 2
    },
    {
      "name": "python sql comment triple quote",
      "regex": "#\\s*sql\\s*\\r?\\n\\s*[rRuUfF]*([\"']{3})([\\s\\S]*?)\\1",
      "captureGroup": 2,
      "flags": "m"
    }
  ],
  "sqlinliner.dialect": "postgresql",
  "sqlinliner.formatterCommand": "sqruff",
  "sqlinliner.formatterArgs": ["fix", "--config", "${workspaceFolder}/.sqruff", "-"],
  "sqlinliner.highlightBackground": null,
  "sqlinliner.highlightBorder": null
}
```

### Formatting

SQL Inliner formats through an external command. Configure the formatter executable and arguments:

```json
{
  "sqlinliner.formatterCommand": "sql-formatter",
  "sqlinliner.formatterArgs": ["--language", "postgresql"]
}
```

SQL Inliner sends the SQL region to the formatter on stdin and replaces it with stdout.
Formatter commands run from the current workspace folder. `formatterArgs` supports `${workspaceFolder}` and `${file}`.

Sqruff example:

```json
{
  "sqlinliner.formatterCommand": "sqruff",
  "sqlinliner.formatterArgs": ["fix", "--config", "${workspaceFolder}/.sqruff", "-"]
}
```

Minimal `.sqruff` for PostgreSQL and `:project` placeholders:

```ini
[sqruff]
dialect = postgres
templater = placeholder
max_line_length = 40

[sqruff:templater:placeholder]
param_style = colon
```

### Dialects

Inline highlighting is powered by `node-sql-parser`. Configure the SQL dialect with `sqlinliner.dialect`:

```json
{
  "sqlinliner.dialect": "postgresql"
}
```

Supported values include `mysql`, `postgresql`, `sqlite`, `bigquery`, `mariadb`, `transactsql`, `snowflake`, `trino`, and others exposed by `node-sql-parser`.

## Settings

- `sqlinliner.enabled`: Enable or disable highlighting.
- `sqlinliner.languages`: VS Code language IDs to scan. Empty means all languages.
- `sqlinliner.patterns`: Regex matchers for inline SQL regions.
- `sqlinliner.dialect`: SQL dialect used by `node-sql-parser`.
- `sqlinliner.formatterCommand`: External formatter executable.
- `sqlinliner.formatterArgs`: Arguments for the external formatter.
- `sqlinliner.highlightBackground`: Optional decoration background. Defaults to no background.
- `sqlinliner.highlightBorder`: Optional decoration border. Defaults to no border.

## Known Limitations

- Inline syntax coloring is semantic-token based, not full TextMate grammar injection.
- Regex matchers do not parse the host language, so tune patterns for your project style.
- Formatting requires an external formatter command such as Sqruff or sql-formatter.
