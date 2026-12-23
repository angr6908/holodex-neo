// Holodex, as the server asks it.
export const API_BASE_URL = "https://holodex.net";
export const SEARCH_URL = `${API_BASE_URL}/api/v3/search/videoSearch`;

// The headers its API wants: those of a page of its own.
export const API_HEADERS = {
  origin: API_BASE_URL,
  referer: `${API_BASE_URL}/`,
  accept: "application/json",
};
