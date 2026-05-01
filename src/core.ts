// Google Ads REST API client - pure TypeScript, no dependencies

const API_VERSION = "v22";
const BASE_URL = `https://googleads.googleapis.com/${API_VERSION}`;

// ── Auth ──

let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;

async function getAccessToken(): Promise<string> {
  // If a direct access token is provided, use it
  if (process.env.GOOGLE_ADS_ACCESS_TOKEN) return process.env.GOOGLE_ADS_ACCESS_TOKEN;

  // Auto-refresh from refresh token
  const refreshToken = process.env.GOOGLE_ADS_REFRESH_TOKEN;
  const clientId = process.env.GOOGLE_ADS_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_ADS_OAUTH_CLIENT_SECRET;

  if (!refreshToken || !clientId || !clientSecret) {
    throw new Error("Set GOOGLE_ADS_ACCESS_TOKEN, or set GOOGLE_ADS_REFRESH_TOKEN + GOOGLE_ADS_OAUTH_CLIENT_ID + GOOGLE_ADS_OAUTH_CLIENT_SECRET for auto-refresh.");
  }

  // Return cached token if still valid (with 60s buffer)
  if (cachedAccessToken && Date.now() < tokenExpiresAt - 60_000) return cachedAccessToken;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  const data: any = await res.json();
  if (data.error) throw new Error(`OAuth refresh failed: ${data.error} - ${data.error_description || ""}`);

  cachedAccessToken = data.access_token;
  tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
  return cachedAccessToken!;
}

function getDeveloperToken(): string {
  const token = process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
  if (!token) throw new Error("GOOGLE_ADS_DEVELOPER_TOKEN not set. Configure it in the extension settings.");
  return token;
}

function getDefaultCustomerId(): string {
  const cid = process.env.GOOGLE_ADS_CUSTOMER_ID;
  if (!cid) throw new Error("GOOGLE_ADS_CUSTOMER_ID not set. Configure it in the extension settings.");
  return cid.replace(/-/g, "");
}

function getLoginCustomerId(): string | undefined {
  const cid = process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID;
  return cid ? cid.replace(/-/g, "") : undefined;
}

function normalizeCustomerId(customerId?: string): string {
  const cid = customerId || getDefaultCustomerId();
  return cid.replace(/-/g, "");
}

// ── HTTP Client ──

async function request<T = any>(
  method: string,
  path: string,
  options: { body?: any; customerId?: string } = {}
): Promise<T> {
  const url = path.startsWith("http") ? path : `${BASE_URL}/${path.replace(/^\//, "")}`;

  const headers: Record<string, string> = {
    "Authorization": `Bearer ${await getAccessToken()}`,
    "developer-token": getDeveloperToken(),
    "User-Agent": "google-ads-cli/1.0.0",
  };

  const loginCid = getLoginCustomerId();
  if (loginCid) {
    headers["login-customer-id"] = loginCid;
  }

  const fetchOpts: RequestInit = { method: method.toUpperCase(), headers };

  if (options.body && !["GET", "HEAD"].includes(method.toUpperCase())) {
    headers["Content-Type"] = "application/json";
    fetchOpts.body = JSON.stringify(options.body);
  }

  const res = await fetch(url, fetchOpts);

  if (res.status === 204) return null as T;

  let data: any;
  try { data = await res.json(); }
  catch { data = await res.text().catch(() => null); }

  if (data?.error) {
    const e = data.error;
    const details = e.details?.map((d: any) => d.errors?.map((err: any) => err.message).join("; ")).join("; ") || "";
    throw new Error(`Google Ads API error (${e.code || res.status}): ${e.message}${details ? ` - ${details}` : ""}`);
  }

  if (!res.ok) {
    const errStr = typeof data === "string" ? data : JSON.stringify(data);
    throw new Error(`Google Ads API error (${res.status}): ${errStr}`);
  }

  return data as T;
}

// ── GAQL Query (searchStream) ──

export async function gaqlQuery(query: string, customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  const data: any = await request("POST", `customers/${cid}/googleAds:searchStream`, {
    body: { query },
  });
  // searchStream returns an array of batches, each with a results array
  const results: any[] = [];
  if (Array.isArray(data)) {
    for (const batch of data) {
      if (batch.results) results.push(...batch.results);
    }
  } else if (data?.results) {
    results.push(...data.results);
  }
  return results;
}

// ── Account ──

export async function listAccessibleCustomers(): Promise<any> {
  return request("GET", "customers:listAccessibleCustomers");
}

export async function getAccount(customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  return gaqlQuery(
    `SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.auto_tagging_enabled, customer.manager, customer.test_account FROM customer`,
    cid
  );
}

// ── Campaigns ──

export async function listCampaigns(customerId?: string, status?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type, campaign.campaign_budget, campaign.start_date, campaign.end_date, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign`;
  if (status) query += ` WHERE campaign.status = '${status}'`;
  query += ` ORDER BY campaign.name`;
  return gaqlQuery(query, cid);
}

export async function getCampaign(campaignId: string, customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  return gaqlQuery(
    `SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.advertising_channel_sub_type, campaign.bidding_strategy_type, campaign.campaign_budget, campaign.start_date, campaign.end_date, campaign.serving_status, campaign.ad_serving_optimization_status, campaign.network_settings.target_google_search, campaign.network_settings.target_search_network, campaign.network_settings.target_content_network, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr, metrics.average_cpc FROM campaign WHERE campaign.id = ${campaignId}`,
    cid
  );
}

export async function createCampaign(customerId: string | undefined, params: {
  name: string;
  advertisingChannelType: string;
  status?: string;
  campaignBudget: string; // resource name: customers/{cid}/campaignBudgets/{bid}
  biddingStrategyType?: string;
  startDate?: string;
  endDate?: string;
  networkSettings?: any;
  manualCpc?: any;
  maximizeConversions?: any;
  maximizeConversionValue?: any;
  targetCpa?: any;
  targetRoas?: any;
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const operation: any = {
    create: {
      name: params.name,
      advertisingChannelType: params.advertisingChannelType,
      status: params.status || "PAUSED",
      campaignBudget: params.campaignBudget,
    },
  };
  if (params.startDate) operation.create.startDate = params.startDate;
  if (params.endDate) operation.create.endDate = params.endDate;
  if (params.networkSettings) operation.create.networkSettings = params.networkSettings;
  if (params.manualCpc) operation.create.manualCpc = params.manualCpc;
  if (params.maximizeConversions) operation.create.maximizeConversions = params.maximizeConversions;
  if (params.maximizeConversionValue) operation.create.maximizeConversionValue = params.maximizeConversionValue;
  if (params.targetCpa) operation.create.targetCpa = params.targetCpa;
  if (params.targetRoas) operation.create.targetRoas = params.targetRoas;
  return request("POST", `customers/${cid}/campaigns:mutate`, {
    body: { operations: [operation] },
  });
}

export async function updateCampaign(campaignResourceName: string, customerId: string | undefined, params: {
  name?: string;
  status?: string;
  campaignBudget?: string;
  startDate?: string;
  endDate?: string;
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const update: any = { resourceName: campaignResourceName };
  const updateMask: string[] = [];
  if (params.name !== undefined) { update.name = params.name; updateMask.push("name"); }
  if (params.status !== undefined) { update.status = params.status; updateMask.push("status"); }
  if (params.campaignBudget !== undefined) { update.campaignBudget = params.campaignBudget; updateMask.push("campaign_budget"); }
  if (params.startDate !== undefined) { update.startDate = params.startDate; updateMask.push("start_date"); }
  if (params.endDate !== undefined) { update.endDate = params.endDate; updateMask.push("end_date"); }
  return request("POST", `customers/${cid}/campaigns:mutate`, {
    body: { operations: [{ update, updateMask: updateMask.join(",") }] },
  });
}

export async function deleteCampaign(campaignResourceName: string, customerId?: string): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  return request("POST", `customers/${cid}/campaigns:mutate`, {
    body: { operations: [{ remove: campaignResourceName }] },
  });
}

// ── Campaign Budgets ──

export async function listBudgets(customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  return gaqlQuery(
    `SELECT campaign_budget.id, campaign_budget.name, campaign_budget.amount_micros, campaign_budget.delivery_method, campaign_budget.status, campaign_budget.total_amount_micros, campaign_budget.type FROM campaign_budget ORDER BY campaign_budget.name`,
    cid
  );
}

export async function createBudget(customerId: string | undefined, params: {
  name: string;
  amountMicros: string; // string for large numbers
  deliveryMethod?: string;
  explicitlyShared?: boolean;
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const create: any = {
    name: params.name,
    amountMicros: params.amountMicros,
  };
  if (params.deliveryMethod) create.deliveryMethod = params.deliveryMethod;
  if (params.explicitlyShared !== undefined) create.explicitlyShared = params.explicitlyShared;
  return request("POST", `customers/${cid}/campaignBudgets:mutate`, {
    body: { operations: [{ create }] },
  });
}

export async function updateBudget(budgetResourceName: string, customerId: string | undefined, params: {
  amountMicros?: string;
  name?: string;
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const update: any = { resourceName: budgetResourceName };
  const updateMask: string[] = [];
  if (params.amountMicros !== undefined) { update.amountMicros = params.amountMicros; updateMask.push("amount_micros"); }
  if (params.name !== undefined) { update.name = params.name; updateMask.push("name"); }
  return request("POST", `customers/${cid}/campaignBudgets:mutate`, {
    body: { operations: [{ update, updateMask: updateMask.join(",") }] },
  });
}

// ── Ad Groups ──

export async function listAdGroups(campaignId?: string, customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.type, ad_group.campaign, ad_group.cpc_bid_micros, ad_group.cpm_bid_micros, metrics.impressions, metrics.clicks, metrics.cost_micros FROM ad_group`;
  if (campaignId) query += ` WHERE campaign.id = ${campaignId}`;
  query += ` ORDER BY ad_group.name`;
  return gaqlQuery(query, cid);
}

export async function getAdGroup(adGroupId: string, customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  return gaqlQuery(
    `SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.type, ad_group.campaign, ad_group.cpc_bid_micros, ad_group.cpm_bid_micros, ad_group.target_cpa_micros, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr, metrics.average_cpc FROM ad_group WHERE ad_group.id = ${adGroupId}`,
    cid
  );
}

export async function createAdGroup(customerId: string | undefined, params: {
  name: string;
  campaign: string; // resource name
  type?: string;
  status?: string;
  cpcBidMicros?: string;
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const create: any = {
    name: params.name,
    campaign: params.campaign,
    type: params.type || "SEARCH_STANDARD",
    status: params.status || "ENABLED",
  };
  if (params.cpcBidMicros) create.cpcBidMicros = params.cpcBidMicros;
  return request("POST", `customers/${cid}/adGroupAds:mutate`.replace("adGroupAds", "adGroups"), {
    body: { operations: [{ create }] },
  });
}

export async function updateAdGroup(adGroupResourceName: string, customerId: string | undefined, params: {
  name?: string;
  status?: string;
  cpcBidMicros?: string;
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const update: any = { resourceName: adGroupResourceName };
  const updateMask: string[] = [];
  if (params.name !== undefined) { update.name = params.name; updateMask.push("name"); }
  if (params.status !== undefined) { update.status = params.status; updateMask.push("status"); }
  if (params.cpcBidMicros !== undefined) { update.cpcBidMicros = params.cpcBidMicros; updateMask.push("cpc_bid_micros"); }
  return request("POST", `customers/${cid}/adGroups:mutate`, {
    body: { operations: [{ update, updateMask: updateMask.join(",") }] },
  });
}

export async function deleteAdGroup(adGroupResourceName: string, customerId?: string): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  return request("POST", `customers/${cid}/adGroups:mutate`, {
    body: { operations: [{ remove: adGroupResourceName }] },
  });
}

// ── Ads (Ad Group Ads) ──

export async function listAds(adGroupId?: string, customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.ad_group, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.ad.final_urls, metrics.impressions, metrics.clicks, metrics.cost_micros FROM ad_group_ad`;
  if (adGroupId) query += ` WHERE ad_group.id = ${adGroupId}`;
  query += ` ORDER BY ad_group_ad.ad.id`;
  return gaqlQuery(query, cid);
}

export async function getAd(adId: string, adGroupId: string, customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  return gaqlQuery(
    `SELECT ad_group_ad.ad.id, ad_group_ad.ad.name, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.ad_group, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.ad.responsive_search_ad.path1, ad_group_ad.ad.responsive_search_ad.path2, ad_group_ad.ad.final_urls, ad_group_ad.ad.final_mobile_urls, ad_group_ad.ad.tracking_url_template, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.ctr FROM ad_group_ad WHERE ad_group_ad.ad.id = ${adId} AND ad_group.id = ${adGroupId}`,
    cid
  );
}

export async function createResponsiveSearchAd(customerId: string | undefined, params: {
  adGroup: string; // resource name
  headlines: { text: string; pinnedField?: string }[];
  descriptions: { text: string; pinnedField?: string }[];
  finalUrls: string[];
  path1?: string;
  path2?: string;
  trackingUrlTemplate?: string;
  status?: string;
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const create: any = {
    adGroup: params.adGroup,
    status: params.status || "ENABLED",
    ad: {
      responsiveSearchAd: {
        headlines: params.headlines.map(h => ({ text: h.text, ...(h.pinnedField ? { pinnedField: h.pinnedField } : {}) })),
        descriptions: params.descriptions.map(d => ({ text: d.text, ...(d.pinnedField ? { pinnedField: d.pinnedField } : {}) })),
        ...(params.path1 ? { path1: params.path1 } : {}),
        ...(params.path2 ? { path2: params.path2 } : {}),
      },
      finalUrls: params.finalUrls,
      ...(params.trackingUrlTemplate ? { trackingUrlTemplate: params.trackingUrlTemplate } : {}),
    },
  };
  return request("POST", `customers/${cid}/adGroupAds:mutate`, {
    body: { operations: [{ create }] },
  });
}

export async function updateAd(adGroupAdResourceName: string, customerId: string | undefined, params: {
  status?: string;
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const update: any = { resourceName: adGroupAdResourceName };
  const updateMask: string[] = [];
  if (params.status !== undefined) { update.status = params.status; updateMask.push("status"); }
  return request("POST", `customers/${cid}/adGroupAds:mutate`, {
    body: { operations: [{ update, updateMask: updateMask.join(",") }] },
  });
}

export async function deleteAd(adGroupAdResourceName: string, customerId?: string): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  return request("POST", `customers/${cid}/adGroupAds:mutate`, {
    body: { operations: [{ remove: adGroupAdResourceName }] },
  });
}

// ── Keywords (Ad Group Criteria) ──

export async function listKeywords(adGroupId?: string, customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.ad_group, ad_group_criterion.quality_info.quality_score, metrics.impressions, metrics.clicks, metrics.cost_micros FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD'`;
  if (adGroupId) query += ` AND ad_group.id = ${adGroupId}`;
  query += ` ORDER BY ad_group_criterion.keyword.text`;
  return gaqlQuery(query, cid);
}

export async function addKeywords(customerId: string | undefined, params: {
  adGroup: string; // resource name
  keywords: { text: string; matchType: string }[];
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const operations = params.keywords.map(kw => ({
    create: {
      adGroup: params.adGroup,
      keyword: { text: kw.text, matchType: kw.matchType },
      status: "ENABLED",
    },
  }));
  return request("POST", `customers/${cid}/adGroupCriteria:mutate`, {
    body: { operations },
  });
}

export async function removeKeyword(criterionResourceName: string, customerId?: string): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  return request("POST", `customers/${cid}/adGroupCriteria:mutate`, {
    body: { operations: [{ remove: criterionResourceName }] },
  });
}

export async function getKeywordIdeas(customerId: string | undefined, params: {
  keywords?: string[];
  url?: string;
  language?: string; // resource name e.g. languageConstants/1000 (English)
  geoTargets?: string[]; // resource names e.g. geoTargetConstants/2840 (US)
}): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  const body: any = {
    language: params.language || "languageConstants/1000",
    geoTargetConstants: params.geoTargets || ["geoTargetConstants/2840"],
  };
  if (params.keywords?.length) {
    body.keywordSeed = { keywords: params.keywords };
  }
  if (params.url) {
    body.urlSeed = { url: params.url };
  }
  if (params.keywords?.length && params.url) {
    body.keywordAndUrlSeed = { url: params.url, keywords: params.keywords };
    delete body.keywordSeed;
    delete body.urlSeed;
  }
  return request("POST", `customers/${cid}/keywordPlanIdeas:generateKeywordIdeas`, { body });
}

// ── Reporting / Performance ──

export async function campaignPerformance(customerId: string | undefined, params: {
  dateRange?: string; // GAQL date range e.g. 'LAST_30_DAYS'
  startDate?: string;
  endDate?: string;
  status?: string;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT campaign.id, campaign.name, campaign.status, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.cost_micros, metrics.conversions, metrics.conversions_value, metrics.cost_per_conversion, metrics.all_conversions, metrics.view_through_conversions FROM campaign`;
  const conditions: string[] = [];
  if (params.status) conditions.push(`campaign.status = '${params.status}'`);
  if (params.startDate && params.endDate) conditions.push(`segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'`);
  if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
  query += ` ORDER BY metrics.cost_micros DESC`;
  if (params.dateRange && !params.startDate) {
    query = query.replace("FROM campaign", `FROM campaign WHERE segments.date DURING ${params.dateRange}`);
  }
  return gaqlQuery(query, cid);
}

export async function adGroupPerformance(customerId: string | undefined, params: {
  campaignId?: string;
  dateRange?: string;
  startDate?: string;
  endDate?: string;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT ad_group.id, ad_group.name, ad_group.status, campaign.name, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.cost_micros, metrics.conversions, metrics.cost_per_conversion FROM ad_group`;
  const conditions: string[] = [];
  if (params.campaignId) conditions.push(`campaign.id = ${params.campaignId}`);
  if (params.startDate && params.endDate) conditions.push(`segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'`);
  if (params.dateRange) conditions.push(`segments.date DURING ${params.dateRange}`);
  if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
  query += ` ORDER BY metrics.cost_micros DESC`;
  return gaqlQuery(query, cid);
}

export async function adPerformance(customerId: string | undefined, params: {
  campaignId?: string;
  adGroupId?: string;
  dateRange?: string;
  startDate?: string;
  endDate?: string;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.status, ad_group.name, campaign.name, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.final_urls, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.cost_micros, metrics.conversions FROM ad_group_ad`;
  const conditions: string[] = [];
  if (params.campaignId) conditions.push(`campaign.id = ${params.campaignId}`);
  if (params.adGroupId) conditions.push(`ad_group.id = ${params.adGroupId}`);
  if (params.startDate && params.endDate) conditions.push(`segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'`);
  if (params.dateRange) conditions.push(`segments.date DURING ${params.dateRange}`);
  if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
  query += ` ORDER BY metrics.cost_micros DESC`;
  return gaqlQuery(query, cid);
}

export async function keywordPerformance(customerId: string | undefined, params: {
  campaignId?: string;
  adGroupId?: string;
  dateRange?: string;
  startDate?: string;
  endDate?: string;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.quality_info.quality_score, ad_group.name, campaign.name, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.cost_micros, metrics.conversions, metrics.cost_per_conversion FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD'`;
  if (params.campaignId) query += ` AND campaign.id = ${params.campaignId}`;
  if (params.adGroupId) query += ` AND ad_group.id = ${params.adGroupId}`;
  if (params.startDate && params.endDate) query += ` AND segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'`;
  if (params.dateRange) query += ` AND segments.date DURING ${params.dateRange}`;
  query += ` ORDER BY metrics.cost_micros DESC`;
  return gaqlQuery(query, cid);
}

export async function searchTermReport(customerId: string | undefined, params: {
  campaignId?: string;
  adGroupId?: string;
  dateRange?: string;
  startDate?: string;
  endDate?: string;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT search_term_view.search_term, search_term_view.status, campaign.name, ad_group.name, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.cost_micros, metrics.conversions FROM search_term_view`;
  const conditions: string[] = [];
  if (params.campaignId) conditions.push(`campaign.id = ${params.campaignId}`);
  if (params.adGroupId) conditions.push(`ad_group.id = ${params.adGroupId}`);
  if (params.startDate && params.endDate) conditions.push(`segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'`);
  if (params.dateRange) conditions.push(`segments.date DURING ${params.dateRange}`);
  if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
  query += ` ORDER BY metrics.impressions DESC`;
  return gaqlQuery(query, cid);
}

export async function geoReport(customerId: string | undefined, params: {
  campaignId?: string;
  dateRange?: string;
  startDate?: string;
  endDate?: string;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT geographic_view.country_criterion_id, geographic_view.location_type, campaign.name, metrics.impressions, metrics.clicks, metrics.ctr, metrics.cost_micros, metrics.conversions FROM geographic_view`;
  const conditions: string[] = [];
  if (params.campaignId) conditions.push(`campaign.id = ${params.campaignId}`);
  if (params.startDate && params.endDate) conditions.push(`segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'`);
  if (params.dateRange) conditions.push(`segments.date DURING ${params.dateRange}`);
  if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
  query += ` ORDER BY metrics.impressions DESC`;
  return gaqlQuery(query, cid);
}

export async function deviceReport(customerId: string | undefined, params: {
  campaignId?: string;
  dateRange?: string;
  startDate?: string;
  endDate?: string;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT segments.device, campaign.name, metrics.impressions, metrics.clicks, metrics.ctr, metrics.average_cpc, metrics.cost_micros, metrics.conversions FROM campaign`;
  const conditions: string[] = [];
  if (params.campaignId) conditions.push(`campaign.id = ${params.campaignId}`);
  if (params.startDate && params.endDate) conditions.push(`segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'`);
  if (params.dateRange) conditions.push(`segments.date DURING ${params.dateRange}`);
  if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
  query += ` ORDER BY metrics.impressions DESC`;
  return gaqlQuery(query, cid);
}

export async function ageGenderReport(customerId: string | undefined, params: {
  campaignId?: string;
  dateRange?: string;
  startDate?: string;
  endDate?: string;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT ad_group_criterion.age_range_type, ad_group_criterion.gender.type, campaign.name, metrics.impressions, metrics.clicks, metrics.ctr, metrics.cost_micros, metrics.conversions FROM gender_view`;
  const conditions: string[] = [];
  if (params.campaignId) conditions.push(`campaign.id = ${params.campaignId}`);
  if (params.startDate && params.endDate) conditions.push(`segments.date BETWEEN '${params.startDate}' AND '${params.endDate}'`);
  if (params.dateRange) conditions.push(`segments.date DURING ${params.dateRange}`);
  if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
  query += ` ORDER BY metrics.impressions DESC`;
  return gaqlQuery(query, cid);
}

// ── Audiences ──

export async function listAudiences(customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  return gaqlQuery(
    `SELECT campaign_audience_view.resource_name, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign_audience_view ORDER BY metrics.impressions DESC`,
    cid
  );
}

export async function listRemarketingLists(customerId?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  return gaqlQuery(
    `SELECT user_list.id, user_list.name, user_list.description, user_list.membership_status, user_list.size_for_display, user_list.size_for_search, user_list.type FROM user_list ORDER BY user_list.name`,
    cid
  );
}

// ── Extensions ──

export async function listExtensions(customerId?: string, type?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT asset.id, asset.name, asset.type, asset.sitelink_asset.description1, asset.sitelink_asset.description2, asset.sitelink_asset.link_text, asset.callout_asset.callout_text, asset.structured_snippet_asset.header, asset.structured_snippet_asset.values FROM asset`;
  if (type) query += ` WHERE asset.type = '${type}'`;
  query += ` ORDER BY asset.id`;
  return gaqlQuery(query, cid);
}

// ── Recommendations ──

export async function listRecommendations(customerId?: string, type?: string): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT recommendation.resource_name, recommendation.type, recommendation.impact.base_metrics.impressions, recommendation.impact.base_metrics.clicks, recommendation.impact.base_metrics.cost_micros, recommendation.impact.potential_metrics.impressions, recommendation.impact.potential_metrics.clicks, recommendation.campaign FROM recommendation`;
  if (type) query += ` WHERE recommendation.type = '${type}'`;
  return gaqlQuery(query, cid);
}

export async function applyRecommendation(recommendationResourceName: string, customerId?: string): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  return request("POST", `customers/${cid}/recommendations:apply`, {
    body: { operations: [{ resourceName: recommendationResourceName }] },
  });
}

export async function dismissRecommendation(recommendationResourceName: string, customerId?: string): Promise<any> {
  const cid = normalizeCustomerId(customerId);
  return request("POST", `customers/${cid}/recommendations:dismiss`, {
    body: { operations: [{ resourceName: recommendationResourceName }] },
  });
}

// ── Change History ──

export async function getChangeHistory(customerId: string | undefined, params: {
  startDate?: string;
  endDate?: string;
  resourceType?: string;
  limit?: number;
}): Promise<any[]> {
  const cid = normalizeCustomerId(customerId);
  let query = `SELECT change_event.change_date_time, change_event.change_resource_type, change_event.changed_fields, change_event.client_type, change_event.user_email, change_event.old_resource, change_event.new_resource, change_event.resource_change_operation, change_event.campaign, change_event.ad_group FROM change_event`;
  const conditions: string[] = [];
  if (params.startDate && params.endDate) conditions.push(`change_event.change_date_time BETWEEN '${params.startDate}' AND '${params.endDate}'`);
  if (params.resourceType) conditions.push(`change_event.change_resource_type = '${params.resourceType}'`);
  if (conditions.length) query += ` WHERE ${conditions.join(" AND ")}`;
  query += ` ORDER BY change_event.change_date_time DESC`;
  if (params.limit) query += ` LIMIT ${params.limit}`;
  return gaqlQuery(query, cid);
}

// ── Formatter ──

export function formatJson(data: any): string {
  return JSON.stringify(data, null, 2);
}
