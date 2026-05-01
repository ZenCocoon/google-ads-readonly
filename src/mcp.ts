#!/usr/bin/env node
// Google Ads REST API MCP server (read-only) - raw JSON-RPC over stdio
import { createInterface } from "node:readline";
import {
  gaqlQuery, listAccessibleCustomers, getAccount,
  listCampaigns, getCampaign,
  listBudgets,
  listAdGroups, getAdGroup,
  listAds, getAd,
  listKeywords, getKeywordIdeas,
  campaignPerformance, adGroupPerformance, adPerformance, keywordPerformance,
  searchTermReport, geoReport, deviceReport, ageGenderReport,
  listAudiences, listRemarketingLists,
  listExtensions,
  listRecommendations,
  getChangeHistory,
  formatJson,
} from "./core";

const SERVER_INFO = { name: "google-ads-readonly", version: "1.0.0" };

const TOOLS = [
  // ═══ ACCOUNT ═══
  {
    name: "gads_list_accounts",
    description: "List all Google Ads customer accounts accessible with the current credentials.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "gads_get_account",
    description: "Get Google Ads customer account details (name, currency, timezone, manager status).",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID (10 digits, no dashes). Uses default if omitted." },
      },
    },
  },

  // ═══ QUERY ═══
  {
    name: "gads_query",
    description: "Run any GAQL (Google Ads Query Language) query. This is the most powerful tool for reading data. Example: SELECT campaign.id, campaign.name, metrics.clicks FROM campaign WHERE campaign.status = 'ENABLED' ORDER BY metrics.clicks DESC LIMIT 10",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "GAQL query string (SELECT ... FROM ... WHERE ... ORDER BY ... LIMIT)" },
        customer_id: { type: "string", description: "Customer ID. Uses default if omitted." },
      },
      required: ["query"],
    },
  },

  // ═══ CAMPAIGNS ═══
  {
    name: "gads_list_campaigns",
    description: "List all campaigns with basic metrics (impressions, clicks, cost).",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        status: { type: "string", description: "Filter by status: ENABLED, PAUSED, REMOVED" },
      },
    },
  },
  {
    name: "gads_get_campaign",
    description: "Get detailed campaign info including network settings and performance metrics.",
    inputSchema: {
      type: "object",
      properties: {
        campaign_id: { type: "string", description: "Campaign ID (numeric)" },
        customer_id: { type: "string", description: "Customer ID" },
      },
      required: ["campaign_id"],
    },
  },

  // ═══ CAMPAIGN BUDGETS ═══
  {
    name: "gads_list_budgets",
    description: "List all campaign budgets.",
    inputSchema: {
      type: "object",
      properties: { customer_id: { type: "string", description: "Customer ID" } },
    },
  },

  // ═══ AD GROUPS ═══
  {
    name: "gads_list_ad_groups",
    description: "List ad groups, optionally filtered by campaign.",
    inputSchema: {
      type: "object",
      properties: {
        campaign_id: { type: "string", description: "Filter by campaign ID" },
        customer_id: { type: "string", description: "Customer ID" },
      },
    },
  },
  {
    name: "gads_get_ad_group",
    description: "Get ad group details with performance metrics.",
    inputSchema: {
      type: "object",
      properties: {
        ad_group_id: { type: "string", description: "Ad Group ID" },
        customer_id: { type: "string", description: "Customer ID" },
      },
      required: ["ad_group_id"],
    },
  },

  // ═══ ADS ═══
  {
    name: "gads_list_ads",
    description: "List ads, optionally filtered by ad group.",
    inputSchema: {
      type: "object",
      properties: {
        ad_group_id: { type: "string", description: "Filter by ad group ID" },
        customer_id: { type: "string", description: "Customer ID" },
      },
    },
  },
  {
    name: "gads_get_ad",
    description: "Get ad details including headlines, descriptions, and performance.",
    inputSchema: {
      type: "object",
      properties: {
        ad_id: { type: "string", description: "Ad ID" },
        ad_group_id: { type: "string", description: "Ad Group ID (required to identify the ad)" },
        customer_id: { type: "string", description: "Customer ID" },
      },
      required: ["ad_id", "ad_group_id"],
    },
  },

  // ═══ KEYWORDS ═══
  {
    name: "gads_list_keywords",
    description: "List keywords with match types, quality scores, and performance metrics.",
    inputSchema: {
      type: "object",
      properties: {
        ad_group_id: { type: "string", description: "Filter by ad group ID" },
        customer_id: { type: "string", description: "Customer ID" },
      },
    },
  },
  {
    name: "gads_get_keyword_ideas",
    description: "Generate keyword suggestions using KeywordPlanIdeaService. Provide seed keywords and/or a URL.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        keywords: { type: "array", items: { type: "string" }, description: "Seed keywords" },
        url: { type: "string", description: "URL to analyze for keyword ideas" },
        language: { type: "string", description: "Language resource name (default: languageConstants/1000 for English)" },
        geo_targets: { type: "array", items: { type: "string" }, description: "Geo target resource names (default: geoTargetConstants/2840 for US)" },
      },
    },
  },

  // ═══ REPORTING / PERFORMANCE ═══
  {
    name: "gads_campaign_performance",
    description: "Campaign performance report with impressions, clicks, CTR, CPC, conversions, and cost.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        date_range: { type: "string", description: "Preset: LAST_7_DAYS, LAST_30_DAYS, LAST_90_DAYS, THIS_MONTH, LAST_MONTH, ALL_TIME" },
        start_date: { type: "string", description: "Start date YYYY-MM-DD (overrides date_range)" },
        end_date: { type: "string", description: "End date YYYY-MM-DD" },
        status: { type: "string", description: "Filter by campaign status" },
      },
    },
  },
  {
    name: "gads_ad_group_performance",
    description: "Ad group performance report.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        campaign_id: { type: "string", description: "Filter by campaign ID" },
        date_range: { type: "string", description: "Preset date range" },
        start_date: { type: "string", description: "Start date YYYY-MM-DD" },
        end_date: { type: "string", description: "End date YYYY-MM-DD" },
      },
    },
  },
  {
    name: "gads_ad_performance",
    description: "Ad-level performance report.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        campaign_id: { type: "string", description: "Filter by campaign" },
        ad_group_id: { type: "string", description: "Filter by ad group" },
        date_range: { type: "string", description: "Preset date range" },
        start_date: { type: "string", description: "Start date YYYY-MM-DD" },
        end_date: { type: "string", description: "End date YYYY-MM-DD" },
      },
    },
  },
  {
    name: "gads_keyword_performance",
    description: "Keyword performance report with quality scores.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        campaign_id: { type: "string", description: "Filter by campaign" },
        ad_group_id: { type: "string", description: "Filter by ad group" },
        date_range: { type: "string", description: "Preset date range" },
        start_date: { type: "string", description: "Start date YYYY-MM-DD" },
        end_date: { type: "string", description: "End date YYYY-MM-DD" },
      },
    },
  },
  {
    name: "gads_search_term_report",
    description: "Search terms report showing actual search queries that triggered your ads.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        campaign_id: { type: "string", description: "Filter by campaign" },
        ad_group_id: { type: "string", description: "Filter by ad group" },
        date_range: { type: "string", description: "Preset date range" },
        start_date: { type: "string", description: "Start date YYYY-MM-DD" },
        end_date: { type: "string", description: "End date YYYY-MM-DD" },
      },
    },
  },
  {
    name: "gads_geo_report",
    description: "Geographic performance breakdown by location.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        campaign_id: { type: "string", description: "Filter by campaign" },
        date_range: { type: "string", description: "Preset date range" },
        start_date: { type: "string", description: "Start date YYYY-MM-DD" },
        end_date: { type: "string", description: "End date YYYY-MM-DD" },
      },
    },
  },
  {
    name: "gads_device_report",
    description: "Device breakdown (desktop, mobile, tablet) performance.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        campaign_id: { type: "string", description: "Filter by campaign" },
        date_range: { type: "string", description: "Preset date range" },
        start_date: { type: "string", description: "Start date YYYY-MM-DD" },
        end_date: { type: "string", description: "End date YYYY-MM-DD" },
      },
    },
  },
  {
    name: "gads_age_gender_report",
    description: "Demographic breakdown by age and gender.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        campaign_id: { type: "string", description: "Filter by campaign" },
        date_range: { type: "string", description: "Preset date range" },
        start_date: { type: "string", description: "Start date YYYY-MM-DD" },
        end_date: { type: "string", description: "End date YYYY-MM-DD" },
      },
    },
  },

  // ═══ AUDIENCES ═══
  {
    name: "gads_list_audiences",
    description: "List audience segments attached to campaigns with performance data.",
    inputSchema: {
      type: "object",
      properties: { customer_id: { type: "string", description: "Customer ID" } },
    },
  },
  {
    name: "gads_list_remarketing_lists",
    description: "List remarketing/user lists (custom audiences, similar audiences).",
    inputSchema: {
      type: "object",
      properties: { customer_id: { type: "string", description: "Customer ID" } },
    },
  },

  // ═══ EXTENSIONS ═══
  {
    name: "gads_list_extensions",
    description: "List ad extensions (sitelinks, callouts, structured snippets, etc.).",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        type: { type: "string", description: "Filter by type: SITELINK, CALLOUT, STRUCTURED_SNIPPET, CALL, LOCATION, PRICE, PROMOTION" },
      },
    },
  },

  // ═══ RECOMMENDATIONS ═══
  {
    name: "gads_list_recommendations",
    description: "List optimization recommendations from Google (keyword, bid, budget, ad suggestions).",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        type: { type: "string", description: "Filter by type: KEYWORD, ENHANCED_CPC_OPT_IN, SEARCH_PARTNERS_OPT_IN, MAXIMIZE_CONVERSIONS_OPT_IN, TEXT_AD, etc." },
      },
    },
  },

  // ═══ CHANGE HISTORY ═══
  {
    name: "gads_get_change_history",
    description: "Query change history to see who made what changes and when.",
    inputSchema: {
      type: "object",
      properties: {
        customer_id: { type: "string", description: "Customer ID" },
        start_date: { type: "string", description: "Start datetime (YYYY-MM-DD or full ISO)" },
        end_date: { type: "string", description: "End datetime" },
        resource_type: { type: "string", description: "Filter: CAMPAIGN, AD_GROUP, AD_GROUP_AD, AD_GROUP_CRITERION, CAMPAIGN_BUDGET, etc." },
        limit: { type: "number", description: "Max results to return" },
      },
    },
  },
];

async function handleTool(name: string, args: Record<string, any>): Promise<string> {
  switch (name) {
    // Account
    case "gads_list_accounts": return formatJson(await listAccessibleCustomers());
    case "gads_get_account": return formatJson(await getAccount(args.customer_id));

    // Query
    case "gads_query": return formatJson(await gaqlQuery(args.query, args.customer_id));

    // Campaigns
    case "gads_list_campaigns": return formatJson(await listCampaigns(args.customer_id, args.status));
    case "gads_get_campaign": return formatJson(await getCampaign(args.campaign_id, args.customer_id));

    // Budgets
    case "gads_list_budgets": return formatJson(await listBudgets(args.customer_id));

    // Ad Groups
    case "gads_list_ad_groups": return formatJson(await listAdGroups(args.campaign_id, args.customer_id));
    case "gads_get_ad_group": return formatJson(await getAdGroup(args.ad_group_id, args.customer_id));

    // Ads
    case "gads_list_ads": return formatJson(await listAds(args.ad_group_id, args.customer_id));
    case "gads_get_ad": return formatJson(await getAd(args.ad_id, args.ad_group_id, args.customer_id));

    // Keywords
    case "gads_list_keywords": return formatJson(await listKeywords(args.ad_group_id, args.customer_id));
    case "gads_get_keyword_ideas": return formatJson(await getKeywordIdeas(args.customer_id, {
      keywords: args.keywords,
      url: args.url,
      language: args.language,
      geoTargets: args.geo_targets,
    }));

    // Reporting
    case "gads_campaign_performance": return formatJson(await campaignPerformance(args.customer_id, {
      dateRange: args.date_range, startDate: args.start_date, endDate: args.end_date, status: args.status,
    }));
    case "gads_ad_group_performance": return formatJson(await adGroupPerformance(args.customer_id, {
      campaignId: args.campaign_id, dateRange: args.date_range, startDate: args.start_date, endDate: args.end_date,
    }));
    case "gads_ad_performance": return formatJson(await adPerformance(args.customer_id, {
      campaignId: args.campaign_id, adGroupId: args.ad_group_id, dateRange: args.date_range, startDate: args.start_date, endDate: args.end_date,
    }));
    case "gads_keyword_performance": return formatJson(await keywordPerformance(args.customer_id, {
      campaignId: args.campaign_id, adGroupId: args.ad_group_id, dateRange: args.date_range, startDate: args.start_date, endDate: args.end_date,
    }));
    case "gads_search_term_report": return formatJson(await searchTermReport(args.customer_id, {
      campaignId: args.campaign_id, adGroupId: args.ad_group_id, dateRange: args.date_range, startDate: args.start_date, endDate: args.end_date,
    }));
    case "gads_geo_report": return formatJson(await geoReport(args.customer_id, {
      campaignId: args.campaign_id, dateRange: args.date_range, startDate: args.start_date, endDate: args.end_date,
    }));
    case "gads_device_report": return formatJson(await deviceReport(args.customer_id, {
      campaignId: args.campaign_id, dateRange: args.date_range, startDate: args.start_date, endDate: args.end_date,
    }));
    case "gads_age_gender_report": return formatJson(await ageGenderReport(args.customer_id, {
      campaignId: args.campaign_id, dateRange: args.date_range, startDate: args.start_date, endDate: args.end_date,
    }));

    // Audiences
    case "gads_list_audiences": return formatJson(await listAudiences(args.customer_id));
    case "gads_list_remarketing_lists": return formatJson(await listRemarketingLists(args.customer_id));

    // Extensions
    case "gads_list_extensions": return formatJson(await listExtensions(args.customer_id, args.type));

    // Recommendations
    case "gads_list_recommendations": return formatJson(await listRecommendations(args.customer_id, args.type));

    // Change History
    case "gads_get_change_history": return formatJson(await getChangeHistory(args.customer_id, {
      startDate: args.start_date, endDate: args.end_date, resourceType: args.resource_type, limit: args.limit,
    }));

    default: throw new Error(`Unknown tool: ${name}`);
  }
}

// ── JSON-RPC ──
function sendResponse(id: number | string, result: any) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function sendError(id: number | string | null, code: number, message: string) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}

async function handleMessage(raw: string) {
  let msg: any;
  try { msg = JSON.parse(raw); } catch { sendError(null, -32700, "Parse error"); return; }
  const { id, method, params } = msg;
  if (id === undefined) return;
  try {
    switch (method) {
      case "initialize":
        sendResponse(id, { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: SERVER_INFO });
        break;
      case "tools/list":
        sendResponse(id, { tools: TOOLS });
        break;
      case "tools/call": {
        const { name, arguments: args } = params;
        try {
          const text = await handleTool(name, args || {});
          sendResponse(id, { content: [{ type: "text", text }] });
        } catch (err: any) {
          sendResponse(id, { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true });
        }
        break;
      }
      case "ping": sendResponse(id, {}); break;
      default: sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err: any) { sendError(id, -32603, err.message); }
}

const rl = createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => { if (line.trim()) handleMessage(line.trim()); });
