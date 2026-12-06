import type { Metadata } from "next";
import { App as AntApp, ConfigProvider } from "antd";
import "./globals.css";
import AntdStyleRegistry from "./AntdStyleRegistry";
import PlatformShell from "./PlatformShell";
import { platformTheme } from "./themeConfig";

export const metadata: Metadata = {
  title: "Stock Watch API Control Center",
  description: "Ant Design control console for stock-market scheduled APIs",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>
        <AntdStyleRegistry>
          <ConfigProvider theme={platformTheme}>
            <AntApp>
              <PlatformShell>{children}</PlatformShell>
            </AntApp>
          </ConfigProvider>
        </AntdStyleRegistry>
      </body>
    </html>
  );
}
