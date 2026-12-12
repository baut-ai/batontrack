/**
 * The refusal shape: a refused call writes nothing and answers
 * { error: { rule, name, text } }. Over MCP the same object is the text of an
 * isError result, prefixed "Refused by <rule> (<name>): ".
 */

export class Refusal extends Error {
  constructor(rule, name, text) {
    super(text);
    this.name = 'Refusal';
    this.rule = rule;
    this.ruleName = name;
    this.text = text;
  }

  toJSON() {
    return { error: { rule: this.rule, name: this.ruleName, text: this.text } };
  }

  get mcpText() {
    return `Refused by ${this.rule} (${this.ruleName}): ${this.text}`;
  }
}

/** A malformed argument: the same shape, rule ARG, naming the argument. */
export const argError = (text) => new Refusal('ARG', 'argument', text);

export const isRefusal = (e) => e instanceof Refusal;
