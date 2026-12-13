/** Google service-account sign-in and small Sheets helpers shared by the scripts. */
import { createSign } from "node:crypto";

export interface ServiceAccount {
  client_email: string;
  private_key: string;
}

export const READONLY = "https://www.googleapis.com/auth/spreadsheets.readonly";
export const READWRITE = "https://www.googleapis.com/auth/spreadsheets";

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

export async function accessToken(sa: ServiceAccount, scope = READONLY): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope,
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(sa.private_key, "base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
  });
  const body = (await res.json()) as { access_token?: string; error_description?: string };
  if (!res.ok || !body.access_token) throw new Error(`Google sign-in failed: ${body.error_description ?? res.status}`);
  return body.access_token;
}

type Cell = string | number;

/** A thin Sheets API client for one spreadsheet. */
export class Sheet {
  constructor(
    private readonly id: string,
    private readonly token: string,
  ) {}

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${this.id}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json", ...init.headers },
    });
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message: string } };
    if (!res.ok) {
      const hint = res.status === 403 ? " (is the sheet shared with the service account as Editor?)" : "";
      throw new Error(`Sheets API ${path.split("?")[0] || "/"} failed: ${body.error?.message ?? res.status}${hint}`);
    }
    return body;
  }

  /** Creates any of the named tabs that don't exist yet; returns the ones it created. */
  async ensureTabs(names: string[]): Promise<string[]> {
    const meta = await this.call<{ sheets: { properties: { title: string } }[] }>("?fields=sheets.properties.title");
    const have = new Set(meta.sheets.map((s) => s.properties.title));
    const missing = names.filter((n) => !have.has(n));
    if (missing.length) {
      await this.call(":batchUpdate", {
        method: "POST",
        body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title } } })) }),
      });
    }
    return missing;
  }

  /** Adds rows to a tab when it has fewer than `rows`, so a fixed-range write fits. */
  async ensureRows(tab: string, rows: number): Promise<void> {
    const meta = await this.call<{ sheets: { properties: { sheetId: number; title: string; gridProperties?: { rowCount?: number } } }[] }>(
      "?fields=sheets.properties(sheetId,title,gridProperties.rowCount)",
    );
    const props = meta.sheets.find((s) => s.properties.title === tab)?.properties;
    if (!props) throw new Error(`No tab named '${tab}'`);
    const have = props.gridProperties?.rowCount ?? 0;
    if (have >= rows) return;
    await this.call(":batchUpdate", {
      method: "POST",
      body: JSON.stringify({ requests: [{ appendDimension: { sheetId: props.sheetId, dimension: "ROWS", length: rows - have } }] }),
    });
  }

  async read(range: string): Promise<string[][]> {
    const body = await this.call<{ values?: unknown[][] }>(
      `/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`,
    );
    return (body.values ?? []).map((r) => r.map((c) => (c ?? "").toString()));
  }

  async clear(range: string): Promise<void> {
    await this.call(`/values/${encodeURIComponent(range)}:clear`, { method: "POST", body: "{}" });
  }

  async write(range: string, values: Cell[][]): Promise<void> {
    await this.call(`/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {
      method: "PUT",
      body: JSON.stringify({ values }),
    });
  }

  async append(range: string, values: Cell[][]): Promise<void> {
    if (!values.length) return;
    await this.call(`/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: "POST",
      body: JSON.stringify({ values }),
    });
  }
}
