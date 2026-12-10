// Shapes captured from the live endpoints on 2026-12-10 (identity fields removed).

export const CLAUDE_PAYLOAD = {
  five_hour: {
    utilization: 42,
    utilization_precise: 42,
    resets_at: "2026-12-10T23:20:00.326211+00:00",
  },
  seven_day: {
    utilization: 5,
    utilization_precise: 4.1,
    resets_at: "2026-12-17T17:00:00.326231+00:00",
  },
  seven_day_opus: null,
  extra_usage: {
    is_enabled: false,
    monthly_limit: 20000,
    used_credits: 0,
    currency: "BRL",
    decimal_places: 2,
  },
  limits: [
    { kind: "session", group: "session", percent: 42, percent_precise: 42, scope: null },
    { kind: "weekly_all", group: "weekly", percent: 5, percent_precise: 4.1, scope: null },
    {
      kind: "weekly_scoped",
      group: "weekly",
      percent: 0,
      percent_precise: 0,
      scope: { model: { id: null, display_name: "Fable" }, surface: null },
    },
  ],
};

export const CODEX_PAYLOAD = {
  plan_type: "plus",
  rate_limit: {
    allowed: true,
    limit_reached: false,
    primary_window: { used_percent: 9, limit_window_seconds: 18000, reset_after_seconds: 14936, reset_at: 1796945082 },
    secondary_window: { used_percent: 17, limit_window_seconds: 604800, reset_after_seconds: 583643, reset_at: 1797513789 },
  },
  credits: { has_credits: false, unlimited: false, balance: "0" },
};

export const AGY_PAYLOAD = {
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.49403953552246094, reset_time: "2026-12-16T16:49:32Z" },
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.8721346259117126, reset_time: "2026-12-10T22:30:15Z" },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            { id: "3p-weekly", window: "weekly", remaining_fraction: 1 },
            { id: "3p-5h", window: "5h", remaining_fraction: 1 },
          ],
        },
      ],
    },
  },
};
