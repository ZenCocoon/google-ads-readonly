# Google Ads Read-Only MCP Server

TypeScript MCP server for the Google Ads REST API (v22). Read-only — no create, update, or delete operations.

**Requires:** `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CUSTOMER_ID`, `GOOGLE_ADS_REFRESH_TOKEN`, `GOOGLE_ADS_OAUTH_CLIENT_ID`, `GOOGLE_ADS_OAUTH_CLIENT_SECRET`

The server auto-refreshes access tokens from the refresh token. Alternatively, set `GOOGLE_ADS_ACCESS_TOKEN` directly (short-lived, ~1 hour).

## Setup

```bash
npm install && npm run build
```

## Getting Google Ads API Credentials

### 1. Developer Token
- Go to [ads.google.com/aw/apicenter](https://ads.google.com/aw/apicenter) in your Manager Account
- Copy your developer token
- For production accounts, apply for Basic Access (Test Access only works with test accounts)

### 2. OAuth2 Client ID & Secret
1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create OAuth2 credentials (Web app type)
2. Add `https://developers.google.com/oauthplayground` as a redirect URI
3. Enable the Google Ads API in your project

### 3. Refresh Token
1. Go to [OAuth2 Playground](https://developers.google.com/oauthplayground), use your own credentials
2. Authorize scope `https://www.googleapis.com/auth/adwords`
3. Exchange for tokens — copy the **Refresh Token** (doesn't expire)

### 4. Customer ID
Your 10-digit ID from the top-right of [ads.google.com](https://ads.google.com), without dashes.

### Optional: Login Customer ID
Set `GOOGLE_ADS_LOGIN_CUSTOMER_ID` if accessing accounts through a Manager (MCC) account.

## Architecture

- `src/core.ts` — Google Ads REST API client. Pure TypeScript, no dependencies. Uses GAQL (Google Ads Query Language) via searchStream endpoint.
- `src/mcp.ts` — MCP server over stdio (JSON-RPC 2.0). Maps 25 tools to core functions.

## MCP Tools (25 total, all read-only)

### Account & Query

| Tool | Description |
|------|-------------|
| `gads_list_accounts` | List accessible customer accounts |
| `gads_get_account` | Account details (name, currency, timezone) |
| `gads_query` | Run any GAQL query — most powerful tool for custom data |

### Structure

| Tool | Description |
|------|-------------|
| `gads_list_campaigns` | List campaigns (filterable by status) |
| `gads_get_campaign` | Campaign details with network settings |
| `gads_list_budgets` | Campaign budgets |
| `gads_list_ad_groups` | Ad groups (filterable by campaign) |
| `gads_get_ad_group` | Ad group details |
| `gads_list_ads` | Ads (filterable by ad group) |
| `gads_get_ad` | Ad details (headlines, descriptions) |
| `gads_list_keywords` | Keywords with match types and quality scores |
| `gads_get_keyword_ideas` | Keyword suggestions from seeds or URLs |

### Performance Reports

| Tool | Parameters | Description |
|------|-----------|-------------|
| `gads_campaign_performance` | date_range, start/end_date, status | Campaign metrics |
| `gads_ad_group_performance` | date_range, start/end_date, campaign_id | Ad group metrics |
| `gads_ad_performance` | date_range, start/end_date, campaign/ad_group_id | Ad metrics |
| `gads_keyword_performance` | date_range, start/end_date, campaign/ad_group_id | Keyword metrics |
| `gads_search_term_report` | date_range, start/end_date, campaign/ad_group_id | Search queries |
| `gads_geo_report` | date_range, start/end_date, campaign_id | Geographic breakdown |
| `gads_device_report` | date_range, start/end_date, campaign_id | Device breakdown |
| `gads_age_gender_report` | date_range, start/end_date, campaign_id | Demographics |

**Date range presets:** LAST_7_DAYS, LAST_30_DAYS, LAST_90_DAYS, THIS_MONTH, LAST_MONTH, ALL_TIME

### Other

| Tool | Description |
|------|-------------|
| `gads_list_audiences` | Audience segments with performance |
| `gads_list_remarketing_lists` | Remarketing/user lists |
| `gads_list_extensions` | Ad extensions (sitelinks, callouts, etc.) |
| `gads_list_recommendations` | Google's optimization recommendations |
| `gads_get_change_history` | Audit trail of account changes |

## Typical Workflow

1. Use `gads_list_accounts` to find accessible accounts
2. Use `gads_list_campaigns` to browse campaigns
3. Drill into `gads_list_ad_groups` → `gads_list_ads` → `gads_list_keywords`
4. Use performance reports for metrics with date ranges
5. Use `gads_query` for anything custom via GAQL
