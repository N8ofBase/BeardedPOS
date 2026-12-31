// The live store's stack, synthesized without bundling or AWS: the alarms, the email reports, the request
// ceiling and the visitor header are really in it.
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { fileURLToPath } from "node:url";
import { it, vi } from "vitest";
import { StoreDemoStack } from "../lib/store-demo-stack.ts";
it("live stack synthesizes with alarms, email reports, limits and the visitor header", () => {
  // cdk always runs in infra; the tests also run from the repo's top folder.
  vi.spyOn(process, "cwd").mockReturnValue(fileURLToPath(new URL("..", import.meta.url)));
  // Any folder does for the built sites: nothing is uploaded.
  const make = (id: string, live: boolean) =>
    new StoreDemoStack(new App({ context: { "aws:cdk:bundling-stacks": [] } }), id, {
      env: { account: "111111111111", region: "us-east-1" },
      domainName: "prismcortex.net",
      subdomain: "x",
      siteDir: "test",
      registerDir: "test",
      registerOwners: [],
      staffEmails: [],
      businessId: "b",
      squareMode: live ? "live" : "sandbox",
      privateDatabase: live,
      alarmEmail: live ? "a@b.c" : undefined,
    });
  const t = Template.fromStack(make("Live", true));
  t.resourceCountIs("AWS::CloudWatch::Alarm", 3);
  t.resourceCountIs("AWS::SES::ConfigurationSetEventDestination", 1);
  t.hasResourceProperties("AWS::ApiGatewayV2::Stage", { DefaultRouteSettings: { ThrottlingRateLimit: 50 } });
  t.hasResourceProperties("AWS::Lambda::Function", {
    Environment: { Variables: Match.objectLike({ SES_CONFIGURATION_SET: Match.anyValue() }) },
  });
  t.hasResourceProperties("AWS::CloudFront::Distribution", {
    DistributionConfig: { CacheBehaviors: [Match.objectLike({ FunctionAssociations: Match.anyValue() })] },
  });
  Template.fromStack(make("Demo", false)).resourceCountIs("AWS::CloudWatch::Alarm", 0);
});
