import * as React from "react";

// On a phone, a page can use the search field in the red bar for its own list,
// so there is one search field on the screen and not two.

const PageSearchContext = React.createContext<{ query: string; setQuery: (query: string) => void }>({ query: "", setQuery: () => {} });

export function PageSearchProvider({ children }: { children: React.ReactNode }) {
  const [query, setQuery] = React.useState("");
  const value = React.useMemo(() => ({ query, setQuery }), [query]);
  return <PageSearchContext.Provider value={value}>{children}</PageSearchContext.Provider>;
}

export function usePageSearch() {
  return React.useContext(PageSearchContext);
}

/** Pages that search their own list from the red bar, and what the field says. */
export const PAGE_SEARCH: Record<string, string> = {
  "/guests": "Guest name or phone",
  "/service-contacts": "Name, phone or service",
};
