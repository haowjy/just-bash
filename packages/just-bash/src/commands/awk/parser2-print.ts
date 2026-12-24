/**
 * Print statement parsing for AWK.
 */

import type { AwkExpr, AwkStmt } from "./ast.js";
import { type Token, TokenType } from "./lexer.js";

/** What the parser gives the parsing of print and printf. */
export interface PrintParserContext {
  advance(): Token;
  match(...types: TokenType[]): boolean;
  check(type: TokenType): boolean;
  expect(type: TokenType, message?: string): Token;
  skipNewlines(): void;
  parseBracketed(): AwkExpr;
  parsePrintArgument(): AwkExpr;
  parseRedirectionTarget(): AwkExpr;
  assertArrayLength(length: number): void;
}

export function parsePrintStatement(p: PrintParserContext): AwkStmt {
  p.expect(TokenType.PRINT);

  let args: AwkExpr[] = [];
  if (
    p.match(
      TokenType.NEWLINE,
      TokenType.SEMICOLON,
      TokenType.RBRACE,
      TokenType.PIPE,
      TokenType.GT,
      TokenType.APPEND,
    )
  ) {
    args.push({ type: "field", index: { type: "number", value: 0 } });
  } else {
    p.assertArrayLength(args.length);
    args.push(p.parsePrintArgument());
    while (p.check(TokenType.COMMA)) {
      p.advance();
      p.skipNewlines();
      p.assertArrayLength(args.length);
      args.push(p.parsePrintArgument());
    }
    // print(a, b)
    if (args.length === 1 && args[0].type === "tuple") args = args[0].elements;
  }

  return { type: "print", args, output: parseRedirection(p) };
}

/** Parse `> file` or `>> file`. */
function parseRedirection(
  p: PrintParserContext,
): { redirect: ">" | ">>"; file: AwkExpr } | undefined {
  if (!p.match(TokenType.GT, TokenType.APPEND)) return undefined;
  const redirect = p.advance().type === TokenType.GT ? ">" : ">>";
  return { redirect, file: p.parseRedirectionTarget() };
}

/**
 * Parse a printf statement.
 */
export function parsePrintfStatement(p: PrintParserContext): AwkStmt {
  p.expect(TokenType.PRINTF);

  // AWK supports both:
  //   printf format, arg1, arg2
  //   printf(format, arg1, arg2)
  // In the parenthesized form, commas are argument separators, NOT the comma operator

  const hasParens = p.check(TokenType.LPAREN);
  if (hasParens) {
    p.advance(); // consume (
    // Skip newlines after opening paren (AWK allows multi-line printf)
    p.skipNewlines();
  }

  const format = hasParens ? p.parseBracketed() : p.parsePrintArgument();
  const args: AwkExpr[] = [];

  while (p.check(TokenType.COMMA)) {
    p.advance();
    // Skip newlines after comma (AWK allows multi-line printf)
    if (hasParens) {
      p.skipNewlines();
    }
    p.assertArrayLength(args.length);
    args.push(hasParens ? p.parseBracketed() : p.parsePrintArgument());
  }

  if (hasParens) {
    // Skip newlines before closing paren
    p.skipNewlines();
    p.expect(TokenType.RPAREN);
  }

  return { type: "printf", format, args, output: parseRedirection(p) };
}
