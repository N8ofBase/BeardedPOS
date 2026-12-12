import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { BBG_RECORDS } from "../lib/bbg-dns.ts";
import { DomainStack, MAIL_FROM_SUBDOMAIN } from "../lib/domain-stack.ts";

const synth = () =>
  Template.fromStack(
    new DomainStack(new App(), "BeardedDomain", {
      env: { account: "111111111111", region: "us-east-1" },
      domainName: "beardedboardgames.com",
      records: BBG_RECORDS,
      website: { kind: "store", distributionDomain: "d123.cloudfront.net" },
    }),
  );

describe("the shop's SES sender", () => {
  it("bounces through mail.beardedboardgames.com so SPF lines up with the From address", () => {
    const t = synth();
    t.hasResourceProperties("AWS::SES::EmailIdentity", {
      EmailIdentity: "beardedboardgames.com",
      MailFromAttributes: { MailFromDomain: "mail.beardedboardgames.com" },
    });
    t.hasResourceProperties("AWS::Route53::RecordSet", {
      Name: "mail.beardedboardgames.com.",
      Type: "MX",
      ResourceRecords: ["10 feedback-smtp.us-east-1.amazonses.com"],
    });
    t.hasResourceProperties("AWS::Route53::RecordSet", {
      Name: "mail.beardedboardgames.com.",
      Type: "TXT",
      ResourceRecords: ['"v=spf1 include:amazonses.com ~all"'],
    });
  });

  it("uses a name no copied record has", () => {
    expect(BBG_RECORDS.some((r) => r.name === MAIL_FROM_SUBDOMAIN)).toBe(false);
  });
});
