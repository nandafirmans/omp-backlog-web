import { describe, expect, test } from 'bun:test';
import { asReadable, displayText, legacyExtractionPrefix } from './messageText';

describe('displayText', () => {
  test('keeps ordinary messages', () => {
    expect(displayText('user', 'hello')).toBe('hello');
    expect(displayText('assistant', 'Clarification for ticket creation from assistant response')).toBe('Clarification for ticket creation from assistant response');
  });

  test('extracts only the answer from a wrapped clarification reply, including CRLF bodies', () => {
    const wrapped = 'Clarification for ticket creation from assistant response 2\r\n\r\nQuestions...\r\n\r\nMy answers:\r\nUse Postgres\r\n\r\nApply my answers (then stop).';
    expect(displayText('user', wrapped)).toBe('Use Postgres');
  });

  test('returns the raw text when the answer marker is missing', () => {
    const text = 'Clarification for ticket creation from assistant response without marker';
    expect(displayText('user', text)).toBe(text);
  });

  test('replaces retired extraction requests', () => {
    expect(displayText('user', `${legacyExtractionPrefix} please`)).toBe('_Task proposal request (retired feature)_');
  });
});

describe('asReadable', () => {
  test('formats assistant JSON as a code block', () => {
    expect(asReadable('assistant', ' {"a":1} ')).toBe('```json\n{\n  "a": 1\n}\n```');
  });

  test('leaves invalid JSON, prose and user text alone', () => {
    expect(asReadable('assistant', '{not json')).toBe('{not json');
    expect(asReadable('assistant', 'plain')).toBe('plain');
    expect(asReadable('user', '{"a":1}')).toBe('{"a":1}');
  });
});
