/**
 * SED Lexer
 *
 * Tokenizes sed scripts into a stream of tokens.
 * Sed has context-sensitive tokenization - the meaning of characters
 * depends heavily on what command is being parsed.
 */

import { ExecutionLimitError } from "../../interpreter/errors.js";
import { readCharEscape } from "./escapes.js";

export enum SedTokenType {
  // Addresses
  NUMBER = "NUMBER",
  DOLLAR = "DOLLAR", // $ - last line
  PATTERN = "PATTERN", // /regex/
  STEP = "STEP", // first~step
  RELATIVE_OFFSET = "RELATIVE_OFFSET", // +N (GNU extension: ,+N range)
  NEXT_MULTIPLE = "NEXT_MULTIPLE", // ~N (GNU extension: ,~N range)

  // Structure
  LBRACE = "LBRACE", // {
  RBRACE = "RBRACE", // }
  SEMICOLON = "SEMICOLON", // ;
  NEWLINE = "NEWLINE",
  COMMA = "COMMA", // , - address range separator
  NEGATION = "NEGATION", // ! - negate address

  // Commands (single character)
  COMMAND = "COMMAND", // p, d, h, H, g, G, x, n, N, P, D, q, Q, z, =, l, F, v

  // Complex commands (parsed specially)
  SUBSTITUTE = "SUBSTITUTE", // s/pattern/replacement/flags
  TRANSLITERATE = "TRANSLITERATE", // y/source/dest/
  LABEL_DEF = "LABEL_DEF", // :name
  BRANCH = "BRANCH", // b [label]
  BRANCH_ON_SUBST = "BRANCH_ON_SUBST", // t [label]
  BRANCH_ON_NO_SUBST = "BRANCH_ON_NO_SUBST", // T [label]
  TEXT_CMD = "TEXT_CMD", // a\, i\, c\ with text
  FILE_READ = "FILE_READ", // r filename
  FILE_READ_LINE = "FILE_READ_LINE", // R filename
  FILE_WRITE = "FILE_WRITE", // w filename
  FILE_WRITE_LINE = "FILE_WRITE_LINE", // W filename
  EXECUTE = "EXECUTE", // e [command]
  VERSION = "VERSION", // v [version]

  EOF = "EOF",
  ERROR = "ERROR",
}

export interface SedToken {
  type: SedTokenType;
  value: string | number;
  // For complex tokens, additional parsed data
  pattern?: string;
  replacement?: string;
  flags?: string;
  source?: string;
  dest?: string;
  text?: string;
  label?: string;
  filename?: string;
  command?: string; // for execute command
  first?: number; // for step address
  step?: number; // for step address
  offset?: number; // for relative offset address (+N)
  multiple?: number; // for next multiple address (~N)
  ignoreCase?: boolean; // for pattern address (/regexp/I)
  line: number;
  column: number;
}

export class SedLexer {
  private input: string;
  private pos = 0;
  private line = 1;
  private column = 1;

  constructor(
    input: string,
    private readonly maxInputLength: number = 1024 * 1024,
    private readonly maxTokens: number = 100_000,
  ) {
    this.input = input;
  }

  tokenize(): SedToken[] {
    if (this.input.length > this.maxInputLength) {
      throw new ExecutionLimitError(
        `sed: script size limit exceeded (${this.maxInputLength} bytes)`,
        "string_length",
      );
    }
    const tokens: SedToken[] = [];
    while (this.pos < this.input.length) {
      const token = this.nextToken();
      if (token) {
        if (tokens.length >= this.maxTokens - 1) {
          throw new ExecutionLimitError(
            `sed: token limit exceeded (${this.maxTokens})`,
            "array_elements",
          );
        }
        tokens.push(token);
      }
    }
    tokens.push(this.makeToken(SedTokenType.EOF, ""));
    return tokens;
  }

  private makeToken(
    type: SedTokenType,
    value: string | number,
    extra?: Partial<SedToken>,
  ): SedToken {
    return { type, value, line: this.line, column: this.column, ...extra };
  }

  private peek(offset = 0): string {
    return this.input[this.pos + offset] || "";
  }

  private advance(): string {
    const ch = this.input[this.pos++] || "";
    if (ch === "\n") {
      this.line++;
      this.column = 1;
    } else {
      this.column++;
    }
    return ch;
  }

  /**
   * Read an escaped string until the delimiter is reached.
   * Handles character escapes such as \n and \t, and \X -> X
   * Returns null if newline is encountered before delimiter.
   */
  private readEscapedString(delimiter: string): string | null {
    let result = "";
    while (this.pos < this.input.length && this.peek() !== delimiter) {
      if (this.peek() === "\\") {
        const decoded =
          this.peek(1) === delimiter ? undefined : this.advanceCharEscape();
        if (decoded === undefined) {
          this.advance();
          result += this.advance();
        } else {
          result += decoded;
        }
      } else if (this.peek() === "\n") {
        return null; // Unterminated - newline before delimiter
      } else {
        result += this.advance();
      }
    }
    return result;
  }

  /** Read a character escape such as \t or \x41, if there is one here. */
  private advanceCharEscape(): string | undefined {
    const decoded = readCharEscape(this.input, this.pos);
    if (!decoded) return undefined;
    while (this.pos < decoded.end) this.advance();
    return decoded.text;
  }

  private skipWhitespace(): void {
    while (this.pos < this.input.length) {
      const ch = this.peek();
      if (ch === " " || ch === "\t" || ch === "\r") {
        this.advance();
      } else if (ch === "#") {
        // Comment - skip to end of line
        while (this.pos < this.input.length && this.peek() !== "\n") {
          this.advance();
        }
      } else {
        break;
      }
    }
  }

  private nextToken(): SedToken | null {
    this.skipWhitespace();

    if (this.pos >= this.input.length) {
      return null;
    }

    const startLine = this.line;
    const startColumn = this.column;
    const ch = this.peek();

    // Newline
    if (ch === "\n") {
      this.advance();
      return {
        type: SedTokenType.NEWLINE,
        value: "\n",
        line: startLine,
        column: startColumn,
      };
    }

    // Semicolon
    if (ch === ";") {
      this.advance();
      return {
        type: SedTokenType.SEMICOLON,
        value: ";",
        line: startLine,
        column: startColumn,
      };
    }

    // Braces
    if (ch === "{") {
      this.advance();
      return {
        type: SedTokenType.LBRACE,
        value: "{",
        line: startLine,
        column: startColumn,
      };
    }
    if (ch === "}") {
      this.advance();
      return {
        type: SedTokenType.RBRACE,
        value: "}",
        line: startLine,
        column: startColumn,
      };
    }

    // Comma (address range separator)
    if (ch === ",") {
      this.advance();
      return {
        type: SedTokenType.COMMA,
        value: ",",
        line: startLine,
        column: startColumn,
      };
    }

    // Negation modifier (!)
    if (ch === "!") {
      this.advance();
      return {
        type: SedTokenType.NEGATION,
        value: "!",
        line: startLine,
        column: startColumn,
      };
    }

    // Dollar (last line address)
    if (ch === "$") {
      this.advance();
      return {
        type: SedTokenType.DOLLAR,
        value: "$",
        line: startLine,
        column: startColumn,
      };
    }

    // Number or step address (first~step)
    if (this.isDigit(ch)) {
      return this.readNumber();
    }

    // Relative offset address +N (GNU extension for ,+N ranges)
    if (ch === "+" && this.isDigit(this.input[this.pos + 1] || "")) {
      return this.readRelativeOffset();
    }

    // Next multiple address ~N (GNU extension for ,~N ranges)
    if (ch === "~" && this.isDigit(this.input[this.pos + 1] || "")) {
      return this.readNextMultiple();
    }

    // Pattern address /regex/ or \cregexc, where c is any character
    if (ch === "/" || ch === "\\") {
      return this.readPattern();
    }

    // Label definition :name
    if (ch === ":") {
      return this.readLabelDef();
    }

    // Commands
    return this.readCommand();
  }

  private readNumber(): SedToken {
    const startLine = this.line;
    const startColumn = this.column;
    let numStr = "";

    while (this.isDigit(this.peek())) {
      numStr += this.advance();
    }

    // Check for step address: first~step
    if (this.peek() === "~") {
      this.advance(); // skip ~
      let stepStr = "";
      while (this.isDigit(this.peek())) {
        stepStr += this.advance();
      }
      const first = parseInt(numStr, 10);
      const step = parseInt(stepStr, 10) || 0;
      return {
        type: SedTokenType.STEP,
        value: `${first}~${step}`,
        first,
        step,
        line: startLine,
        column: startColumn,
      };
    }

    return {
      type: SedTokenType.NUMBER,
      value: parseInt(numStr, 10),
      line: startLine,
      column: startColumn,
    };
  }

  private readRelativeOffset(): SedToken {
    const startLine = this.line;
    const startColumn = this.column;
    this.advance(); // skip +
    let numStr = "";

    while (this.isDigit(this.peek())) {
      numStr += this.advance();
    }

    const offset = parseInt(numStr, 10) || 0;
    return {
      type: SedTokenType.RELATIVE_OFFSET,
      value: `+${offset}`,
      offset,
      line: startLine,
      column: startColumn,
    };
  }

  private readNextMultiple(): SedToken {
    const startLine = this.line;
    const startColumn = this.column;
    this.advance(); // skip ~
    let numStr = "";

    while (this.isDigit(this.peek())) {
      numStr += this.advance();
    }

    const multiple = parseInt(numStr, 10);
    return {
      type: SedTokenType.NEXT_MULTIPLE,
      value: `~${multiple}`,
      multiple,
      line: startLine,
      column: startColumn,
    };
  }

  private readPattern(): SedToken {
    const startLine = this.line;
    const startColumn = this.column;
    if (this.peek() === "\\") {
      this.advance();
    }
    const delimiter = this.advance();
    const pattern = this.readRegex(delimiter);
    if (pattern === null) {
      return {
        type: SedTokenType.ERROR,
        value: "unterminated address regex",
        line: startLine,
        column: startColumn,
      };
    }
    const ignoreCase = this.peek() === "I";
    if (ignoreCase) {
      this.advance();
    }

    return {
      type: SedTokenType.PATTERN,
      value: pattern,
      pattern,
      ignoreCase,
      line: startLine,
      column: startColumn,
    };
  }

  /**
   * Read a regex up to and including its delimiter.
   * Returns null if a newline or the end comes first.
   */
  private readRegex(delimiter: string): string | null {
    let pattern = "";
    while (this.pos < this.input.length) {
      const ch = this.peek();
      if (ch === delimiter || ch === "\n") {
        break;
      }
      if (ch === "[") {
        pattern += this.readBracketExpression();
        continue;
      }
      this.advance();
      if (ch !== "\\") {
        pattern += ch;
      } else if (this.peek() === delimiter) {
        pattern += this.advance();
      } else {
        pattern += "\\";
        if (this.pos < this.input.length && this.peek() !== "\n") {
          pattern += this.advance();
        }
      }
    }

    if (this.peek() !== delimiter) return null;
    this.advance(); // skip delimiter
    return pattern;
  }

  /**
   * Read [...], where the delimiter and backslashes are plain characters.
   * Stops at a newline or the end if the bracket stays open.
   */
  private readBracketExpression(): string {
    let text = this.advance(); // [
    if (this.peek() === "^") {
      text += this.advance();
    }
    if (this.peek() === "]") {
      text += this.advance(); // ] at start is literal
    }
    while (this.pos < this.input.length && this.peek() !== "\n") {
      const ch = this.advance();
      text += ch;
      if (ch === "]") break;
      const kind = this.peek();
      if (ch === "[" && (kind === ":" || kind === "." || kind === "=")) {
        // [:class:], [.x.] and [=x=] end at their own ]
        text += this.advance();
        while (this.pos < this.input.length && this.peek() !== "\n") {
          const inner = this.advance();
          text += inner;
          if (inner === kind && this.peek() === "]") {
            text += this.advance();
            break;
          }
        }
      }
    }
    return text;
  }

  private readLabelDef(): SedToken {
    const startLine = this.line;
    const startColumn = this.column;
    this.advance(); // skip :

    // Skip optional whitespace after colon (GNU sed allows ': label')
    while (this.peek() === " " || this.peek() === "\t") {
      this.advance();
    }

    // Read label name (until whitespace, semicolon, newline, or brace)
    let label = "";
    while (this.pos < this.input.length) {
      const ch = this.peek();
      if (
        ch === " " ||
        ch === "\t" ||
        ch === "\n" ||
        ch === ";" ||
        ch === "}" ||
        ch === "{"
      ) {
        break;
      }
      label += this.advance();
    }

    return {
      type: SedTokenType.LABEL_DEF,
      value: label,
      label,
      line: startLine,
      column: startColumn,
    };
  }

  private readCommand(): SedToken {
    const startLine = this.line;
    const startColumn = this.column;
    const ch = this.advance();

    switch (ch) {
      case "s":
        return this.readSubstitute(startLine, startColumn);

      case "y":
        return this.readTransliterate(startLine, startColumn);

      case "a":
      case "i":
      case "c":
        return this.readTextCommand(ch, startLine, startColumn);

      case "b":
        return this.readBranch(
          SedTokenType.BRANCH,
          "b",
          startLine,
          startColumn,
        );

      case "t":
        return this.readBranch(
          SedTokenType.BRANCH_ON_SUBST,
          "t",
          startLine,
          startColumn,
        );

      case "T":
        return this.readBranch(
          SedTokenType.BRANCH_ON_NO_SUBST,
          "T",
          startLine,
          startColumn,
        );

      case "r":
        return this.readFileCommand(
          SedTokenType.FILE_READ,
          "r",
          startLine,
          startColumn,
        );

      case "R":
        return this.readFileCommand(
          SedTokenType.FILE_READ_LINE,
          "R",
          startLine,
          startColumn,
        );

      case "w":
        return this.readFileCommand(
          SedTokenType.FILE_WRITE,
          "w",
          startLine,
          startColumn,
        );

      case "W":
        return this.readFileCommand(
          SedTokenType.FILE_WRITE_LINE,
          "W",
          startLine,
          startColumn,
        );

      case "e":
        return this.readExecute(startLine, startColumn);

      case "p":
      case "P":
      case "d":
      case "D":
      case "h":
      case "H":
      case "g":
      case "G":
      case "x":
      case "n":
      case "N":
      case "q":
      case "Q":
      case "z":
      case "=":
      case "l":
      case "F":
        return {
          type: SedTokenType.COMMAND,
          value: ch,
          line: startLine,
          column: startColumn,
        };

      case "v":
        return this.readVersion(startLine, startColumn);

      default:
        return {
          type: SedTokenType.ERROR,
          value: ch,
          line: startLine,
          column: startColumn,
        };
    }
  }

  private readSubstitute(startLine: number, startColumn: number): SedToken {
    // Already consumed 's'
    // Read delimiter
    const delimiter = this.advance();
    if (!delimiter || delimiter === "\n") {
      return {
        type: SedTokenType.ERROR,
        value: "s",
        line: startLine,
        column: startColumn,
      };
    }

    const pattern = this.readRegex(delimiter);
    if (pattern === null) {
      return {
        type: SedTokenType.ERROR,
        value: "unterminated substitution pattern",
        line: startLine,
        column: startColumn,
      };
    }

    // Read replacement
    let replacement = "";
    while (this.pos < this.input.length && this.peek() !== delimiter) {
      if (this.peek() === "\\") {
        this.advance(); // consume first backslash
        if (this.pos < this.input.length) {
          const next = this.peek();
          if (next === "\\") {
            // Double backslash - check what follows
            this.advance(); // consume second backslash
            if (this.pos < this.input.length && this.peek() === "\n") {
              // \\<newline> = escaped newline (literal newline in output)
              // This is how BusyBox sed handles multi-line replacements
              replacement += "\n";
              this.advance();
            } else {
              replacement += "\\\\";
            }
          } else if (next === "\n") {
            // \<newline> in replacement: include the newline as literal
            replacement += "\n";
            this.advance();
          } else {
            // Keep the backslash and following character
            replacement += `\\${this.advance()}`;
          }
        } else {
          replacement += "\\";
        }
      } else if (this.peek() === "\n") {
        break;
      } else {
        replacement += this.advance();
      }
    }

    if (this.peek() !== delimiter) {
      return {
        type: SedTokenType.ERROR,
        value: "unterminated `s' command",
        line: startLine,
        column: startColumn,
      };
    }
    this.advance(); // skip closing delimiter

    // Read flags
    let flags = "";
    while (this.isDigit(this.peek()) || "gpiImM".includes(this.peek() || " ")) {
      flags += this.advance();
    }
    let filename: string | undefined;
    if (this.peek() === "w") {
      this.advance();
      filename = "";
      while (this.pos < this.input.length && this.peek() !== "\n") {
        filename += this.advance();
      }
      filename = filename.trim();
    }
    while (this.peek() === " " || this.peek() === "\t") {
      this.advance();
    }
    if (!["", "\n", "\r", ";", "}", "#"].includes(this.peek())) {
      return {
        type: SedTokenType.ERROR,
        value: "unknown option to `s'",
        line: startLine,
        column: startColumn,
      };
    }

    return {
      type: SedTokenType.SUBSTITUTE,
      value: `s${delimiter}${pattern}${delimiter}${replacement}${delimiter}${flags}`,
      pattern,
      replacement,
      flags,
      filename,
      line: startLine,
      column: startColumn,
    };
  }

  private readTransliterate(startLine: number, startColumn: number): SedToken {
    // Already consumed 'y'
    const delimiter = this.advance();
    if (!delimiter || delimiter === "\n") {
      return {
        type: SedTokenType.ERROR,
        value: "y",
        line: startLine,
        column: startColumn,
      };
    }

    // Read source characters
    const source = this.readEscapedString(delimiter);
    if (source === null || this.peek() !== delimiter) {
      return {
        type: SedTokenType.ERROR,
        value: "unterminated transliteration source",
        line: startLine,
        column: startColumn,
      };
    }
    this.advance(); // skip middle delimiter

    // Read dest characters
    const dest = this.readEscapedString(delimiter);
    if (dest === null || this.peek() !== delimiter) {
      return {
        type: SedTokenType.ERROR,
        value: "unterminated transliteration dest",
        line: startLine,
        column: startColumn,
      };
    }
    this.advance(); // skip closing delimiter

    // Check for extra text after y command - only ; } newline or EOF allowed
    // Whitespace followed by more text is an error
    let nextChar = this.peek();
    // Skip whitespace but track if we had any
    while (nextChar === " " || nextChar === "\t") {
      this.advance();
      nextChar = this.peek();
    }
    // After y command, only command separators or EOF allowed
    if (
      nextChar !== "" &&
      nextChar !== ";" &&
      nextChar !== "\n" &&
      nextChar !== "}"
    ) {
      return {
        type: SedTokenType.ERROR,
        value: "extra text at the end of a transform command",
        line: startLine,
        column: startColumn,
      };
    }

    return {
      type: SedTokenType.TRANSLITERATE,
      value: `y${delimiter}${source}${delimiter}${dest}${delimiter}`,
      source,
      dest,
      line: startLine,
      column: startColumn,
    };
  }

  private readTextCommand(
    cmd: string,
    startLine: number,
    startColumn: number,
  ): SedToken {
    // a, i, c commands can be followed by:
    // 1. a\ followed by newline then text (traditional)
    // 2. a text (GNU extension one-liner, text after space)
    // 3. a\text (one-liner that keeps blanks at the start of the text)

    // Skip blanks after the command
    while (this.peek() === " " || this.peek() === "\t") {
      this.advance();
    }
    if (this.pos >= this.input.length) {
      return {
        type: SedTokenType.ERROR,
        value: "expected \\ after `a', `c' or `i'",
        line: startLine,
        column: startColumn,
      };
    }
    let hasLine = false;
    if (this.peek() === "\\") {
      this.advance();
      if (this.peek() === "\n") {
        this.advance();
        hasLine = true;
      } else if (this.peek() === "\\" && this.peek(1) === "\n") {
        this.advance(); // a\\ is an empty line, and does not continue
      }
    }

    // What the command prints. `$a\` has no text and prints nothing, not even
    // an empty line
    let text = "";
    if (hasLine || this.pos < this.input.length) {
      while (this.pos < this.input.length && this.peek() !== "\n") {
        const decoded = this.advanceCharEscape();
        if (decoded !== undefined) {
          text += decoded;
          continue;
        }
        // Another escaped character, or an escaped newline, is itself
        if (this.peek() === "\\") this.advance();
        text += this.advance();
      }
      text += "\n";
    }

    return {
      type: SedTokenType.TEXT_CMD,
      value: cmd,
      text,
      line: startLine,
      column: startColumn,
    };
  }

  private readBranch(
    type: SedTokenType,
    cmd: string,
    startLine: number,
    startColumn: number,
  ): SedToken {
    // Skip whitespace
    while (this.peek() === " " || this.peek() === "\t") {
      this.advance();
    }

    // Read optional label
    let label = "";
    while (this.pos < this.input.length) {
      const ch = this.peek();
      if (
        ch === " " ||
        ch === "\t" ||
        ch === "\n" ||
        ch === ";" ||
        ch === "}" ||
        ch === "{"
      ) {
        break;
      }
      label += this.advance();
    }

    return {
      type,
      value: cmd,
      label: label || undefined,
      line: startLine,
      column: startColumn,
    };
  }

  private readVersion(startLine: number, startColumn: number): SedToken {
    // Skip whitespace
    while (this.peek() === " " || this.peek() === "\t") {
      this.advance();
    }

    // Read optional version string (e.g., "4.5.3")
    let version = "";
    while (this.pos < this.input.length) {
      const ch = this.peek();
      if (
        ch === " " ||
        ch === "\t" ||
        ch === "\n" ||
        ch === ";" ||
        ch === "}" ||
        ch === "{"
      ) {
        break;
      }
      version += this.advance();
    }

    return {
      type: SedTokenType.VERSION,
      value: "v",
      label: version || undefined, // Reuse label field for version string
      line: startLine,
      column: startColumn,
    };
  }

  private readFileCommand(
    type: SedTokenType,
    cmd: string,
    startLine: number,
    startColumn: number,
  ): SedToken {
    // Skip whitespace (but not newline)
    while (this.peek() === " " || this.peek() === "\t") {
      this.advance();
    }

    // Read filename until newline or semicolon
    let filename = "";
    while (this.pos < this.input.length) {
      const ch = this.peek();
      if (ch === "\n" || ch === ";") {
        break;
      }
      filename += this.advance();
    }

    return {
      type,
      value: cmd,
      filename: filename.trim(),
      line: startLine,
      column: startColumn,
    };
  }

  private readExecute(startLine: number, startColumn: number): SedToken {
    // Skip whitespace
    while (this.peek() === " " || this.peek() === "\t") {
      this.advance();
    }

    // Read optional command until newline or semicolon
    let command = "";
    while (this.pos < this.input.length) {
      const ch = this.peek();
      if (ch === "\n" || ch === ";") {
        break;
      }
      command += this.advance();
    }

    return {
      type: SedTokenType.EXECUTE,
      value: "e",
      command: command.trim() || undefined,
      line: startLine,
      column: startColumn,
    };
  }

  private isDigit(ch: string): boolean {
    return ch >= "0" && ch <= "9";
  }
}
