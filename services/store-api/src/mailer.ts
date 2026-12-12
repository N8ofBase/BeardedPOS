// Email to staff, reviewers and shoppers. Offline it only logs; hosted it sends through Amazon SES.
export interface Mailer {
  /** `html` is optional; when given, the email carries both parts (mail filters trust that more). */
  send(to: string, subject: string, text: string, html?: string): Promise<void>;
}

export const logMailer = (log: (line: string) => void = console.log): Mailer => ({
  async send(to, subject) {
    log(`[store mail] to ${to}: ${subject}`);
  },
});

/** Sends through Amazon SES (hosted). `send` is the SES call, so tests can pass their own. */
export function sesMailer(from: string, send: (input: SesEmail) => Promise<unknown>): Mailer {
  return {
    async send(to, subject, text, html) {
      await send({
        FromEmailAddress: from,
        Destination: { ToAddresses: [to] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: text, Charset: "UTF-8" },
              ...(html ? { Html: { Data: html, Charset: "UTF-8" } } : {}),
            },
          },
        },
      });
    },
  };
}

type Part = { Data: string; Charset: "UTF-8" };

export interface SesEmail {
  FromEmailAddress: string;
  Destination: { ToAddresses: string[] };
  Content: { Simple: { Subject: Part; Body: { Text: Part; Html?: Part } } };
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The Beard Buddy sign-in code email. A one-line text-only message with a number in it looks like
 * spam to Gmail and Outlook, so this one says who it's from, why it came, and what to do if it
 * wasn't you, in matching text and HTML parts. No images or tracking links.
 */
export function buddyCodeEmail(
  code: string,
  minutes: number,
  siteUrl: string,
): {
  subject: string;
  text: string;
  html: string;
} {
  const site = siteUrl.replace(/\/+$/, "");
  const host = site.replace(/^https?:\/\//, "");
  const text = [
    "Hi from Bearded Board Games!",
    "",
    `Your Beard Buddy sign-in code is: ${code}`,
    "",
    `Type it on ${host} to see your Beard Bucks. It works for ${minutes} minutes.`,
    "",
    "If you didn't ask for this code, you can ignore this email. Nobody can sign in without it.",
    "",
    "Thanks for being a Beard Buddy,",
    "Bearded Board Games",
    site,
  ].join("\n");
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Your Beard Buddy code</title></head>
<body style="margin:0;padding:24px;background:#f6f1e7;font-family:Arial,Helvetica,sans-serif;color:#2b2118">
<div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px">
<p style="margin:0 0 16px">Hi from Bearded Board Games!</p>
<p style="margin:0 0 8px">Your Beard Buddy sign-in code is:</p>
<p style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:6px">${escapeHtml(code)}</p>
<p style="margin:0 0 16px">Type it on <a href="${escapeHtml(site)}" style="color:#7a4a1e">${escapeHtml(host)}</a> to see your Beard Bucks. It works for ${minutes} minutes.</p>
<p style="margin:0 0 16px;color:#6b5d50;font-size:14px">If you didn't ask for this code, you can ignore this email. Nobody can sign in without it.</p>
<p style="margin:0">Thanks for being a Beard Buddy,<br>Bearded Board Games</p>
</div>
</body></html>`;
  return { subject: `Your Beard Buddy code: ${code}`, text, html };
}
