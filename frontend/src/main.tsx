import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { ProviderBahasa } from "./i18n";
import "./index.css";

type ErrorBoundaryState = { error: Error | null };

class ErrorBoundary extends React.Component<React.PropsWithChildren, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("Kegagalan render aplikasi:", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return <main style={{ margin: "8vh auto", maxWidth: 720, padding: 24, fontFamily: "system-ui", color: "#1D2434" }}>
        <h1 style={{ color: "#B42318", fontSize: 22, fontWeight: 700 }}>Aplikasi mengalami kesalahan saat menampilkan halaman</h1>
        <p style={{ marginTop: 12 }}>Sesi login dan koneksi API dapat berhasil, tetapi ada masalah pada tampilan.</p>
        <pre style={{ marginTop: 16, padding: 16, background: "#F4F5F7", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{this.state.error.message || String(this.state.error)}</pre>
        <button style={{ marginTop: 12, padding: "8px 14px", cursor: "pointer" }} onClick={() => window.location.reload()}>Muat ulang aplikasi</button>
      </main>;
    }
    return this.props.children;
  }
}

const queryClient = new QueryClient();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ProviderBahasa>
        <ErrorBoundary><App /></ErrorBoundary>
      </ProviderBahasa>
    </QueryClientProvider>
  </React.StrictMode>
);
