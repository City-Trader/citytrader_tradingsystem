import { createCorsMatcher } from './cors.util';

describe('createCorsMatcher', () => {
  it('allows exact configured development/staging/production origins and blocks others', () => {
    const matcher = createCorsMatcher({
      allowedOrigins: [
        'http://localhost:3000',
        'https://staging.buihelp.example',
        'https://app.buihelp.example/',
      ],
      isProduction: true,
    });

    expect(matcher.isAllowed(undefined)).toBe(true);
    expect(matcher.isAllowed('http://localhost:3000')).toBe(true);
    expect(matcher.isAllowed('https://staging.buihelp.example')).toBe(true);
    expect(matcher.isAllowed('https://app.buihelp.example')).toBe(true);
    expect(matcher.isAllowed('https://evil.example')).toBe(false);
    expect(matcher.isAllowed('https://app.buihelp.example.evil.com')).toBe(false);
  });

  it('allows only matching Vercel preview origins for the configured project regex', () => {
    const matcher = createCorsMatcher({
      allowedOrigins: ['https://app.buihelp.example'],
      previewOriginRegex: '^https://bui-help-frontend(-[a-z0-9-]+)?\\.vercel\\.app$',
      isProduction: true,
    });

    expect(matcher.isAllowed('https://bui-help-frontend.vercel.app')).toBe(true);
    expect(matcher.isAllowed('https://bui-help-frontend-git-feature-chart-team.vercel.app')).toBe(
      true,
    );
    expect(matcher.isAllowed('https://other-project.vercel.app')).toBe(false);
    expect(matcher.isAllowed('https://bui-help-frontend.vercel.app.attacker.com')).toBe(false);
  });

  it('refuses unanchored preview regexes and wildcard in production', () => {
    expect(() =>
      createCorsMatcher({
        allowedOrigins: [],
        previewOriginRegex: 'vercel\\.app',
        isProduction: true,
      }),
    ).toThrow(/anchored/);

    const prodWildcard = createCorsMatcher({
      allowedOrigins: ['*'],
      isProduction: true,
    });
    expect(prodWildcard.isAllowed('https://evil.example')).toBe(false);
  });
});
