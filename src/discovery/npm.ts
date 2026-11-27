import { type DiscoveryResult, type NpmPage } from "../types.js";

/** The most npm's search gives in one request; it quietly trims anything larger. */
export const NPM_PAGE_SIZE = 250;

/** One page of an npm search (page 1 is the first). Any failure comes back as an empty page. */
export async function searchNpm(query = "mcp-server", page = 1): Promise<NpmPage> {
  const empty: NpmPage = { results: [], total: 0, pageSize: NPM_PAGE_SIZE };
  try {
    const from = (page - 1) * NPM_PAGE_SIZE;
    const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(query)}&size=${NPM_PAGE_SIZE}&from=${from}`;
    const response = await fetch(url);
    if (!response.ok) return empty;

    const data = (await response.json()) as {
      total?: number;
      objects: Array<{
        package: { name: string; description?: string };
      }>;
    };

    const results: DiscoveryResult[] = data.objects.map((obj) => ({
      name: obj.package.name,
      source: "npm" as const,
      description: obj.package.description,
      command: "npx",
      installCommand: `npm install -g ${obj.package.name}`,
    }));
    return { results, total: data.total ?? from + results.length, pageSize: NPM_PAGE_SIZE };
  } catch {
    return empty;
  }
}
