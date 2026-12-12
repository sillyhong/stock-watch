import { createCache, extractStyle, StyleProvider } from "@ant-design/cssinjs";
import Document, { Head, Html, Main, NextScript, type DocumentContext } from "next/document";

class StockWatchDocument extends Document {
  static async getInitialProps(ctx: DocumentContext) {
    const cache = createCache();
    const originalRenderPage = ctx.renderPage;

    ctx.renderPage = () => originalRenderPage({
      enhanceApp: (App) => (props) => (
        <StyleProvider cache={cache}>
          <App {...props} />
        </StyleProvider>
      ),
    });

    const initialProps = await Document.getInitialProps(ctx);
    const styles = extractStyle(cache, { plain: true });

    return {
      ...initialProps,
      styles: (
        <>
          {initialProps.styles}
          <style id="antd-cssinjs" dangerouslySetInnerHTML={{ __html: styles }} />
        </>
      ),
    };
  }

  render() {
    return (
      <Html lang="zh-CN">
        <Head />
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}

export default StockWatchDocument;
