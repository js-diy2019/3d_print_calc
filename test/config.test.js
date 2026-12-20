import { describe, it, expect } from 'vitest';
import { loadConfig } from '../server/config.js';

describe('config', () => {
  it('uses defaults', () => {
    const config = loadConfig({});
    expect(config.port).toBe(3000);
    expect(config.databasePath).toBe('data/app.sqlite');
    expect(config.sessionDays).toBe(30);
    expect(config.appUrl).toBe('http://localhost:3000');
  });

  it('requires APP_URL in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/APP_URL/);
    expect(loadConfig({ NODE_ENV: 'production', APP_URL: 'https://x.example/' }).appUrl).toBe(
      'https://x.example',
    );
  });

  it('rejects invalid values', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ APP_URL: 'not a url' })).toThrow(/APP_URL/);
  });
});
