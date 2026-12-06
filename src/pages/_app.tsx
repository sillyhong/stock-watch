import type { AppProps } from "next/app";
import { App as AntApp, ConfigProvider } from "antd";
import { useRouter } from "next/router";
import "../app/globals.css";
import PlatformShellContent from "../app/PlatformShellContent";
import { platformTheme } from "../app/themeConfig";

export default function StockWatchApp({ Component, pageProps }: AppProps) {
  const router = useRouter();
  return (
    <ConfigProvider theme={platformTheme}>
      <AntApp>
        <PlatformShellContent pathname={router.asPath} navigate={(path) => { void router.push(path); }}>
          <Component {...pageProps} />
        </PlatformShellContent>
      </AntApp>
    </ConfigProvider>
  );
}
