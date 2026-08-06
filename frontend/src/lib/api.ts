import axios from "axios";

const baseURL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api";

const api = axios.create({
  baseURL,
  timeout: 10000,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config) => {
  const token = typeof window !== "undefined" ? window.localStorage.getItem("auth_token") : null;

  if (token) {
    config.headers = config.headers ?? {};
    config.headers.set("Authorization", `Token ${token}`);
  }

  return config;
});

export function buildApiUrl(path: string) {
  return path.startsWith("/") ? path : `/${path}`;
}

export default api;
