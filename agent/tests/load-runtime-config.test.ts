import { describe, expect, it } from "vitest";
import {
  loadAgentsFromRuntimeConfig,
  parseClientNamesEnv,
} from "../shared/load-config";

describe("parseClientNamesEnv", () => {
  it("splits and dedupes", () => {
    expect(parseClientNamesEnv(undefined)).toEqual([]);
    expect(parseClientNamesEnv("")).toEqual([]);
    expect(parseClientNamesEnv("Acme, Beta,Acme")).toEqual(["Acme", "Beta"]);
  });
});

describe("loadAgentsFromRuntimeConfig", () => {
  it("fetches and normalizes AgentsFile JSON", async () => {
    const clientId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          factory_base_url: "https://factory.example.com",
          settings: {
            client_ids: [clientId],
            poll_interval_ms: 4000,
            schedules: [],
          },
          prompts: {
            ticket_created: "c",
            ticket_updated: "u",
            comment_added: "a",
            assignee_changed: "s",
            mention: "m",
            handoff: "h",
            catch_up: "k",
          },
          repos: [],
          agents: [
            {
              name: "pm",
              user_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
              email: "pm@example.com",
              persona: "pm",
              type: "sessions",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const doc = await loadAgentsFromRuntimeConfig({
      factoryBaseUrl: "https://factory.example.com",
      clientNames: ["Acme"],
      sessionCookie: "lt_session=abc",
      fetchImpl,
    });
    expect(doc.settings.client_ids).toEqual([clientId]);
    expect(doc.settings.poll_interval_ms).toBe(4000);
    expect(doc.agents[0].persona).toBe("pm");
  });

  it("throws on HTTP error", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
    await expect(
      loadAgentsFromRuntimeConfig({
        factoryBaseUrl: "https://factory.example.com",
        clientNames: ["Nope"],
        sessionCookie: "x",
        fetchImpl,
      }),
    ).rejects.toThrow(/403/);
  });
});
