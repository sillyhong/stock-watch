"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Drawer, Form, Input, InputNumber, Space, Typography } from "antd";
import { EASTMONEY_SETTINGS_DEFAULTS, EASTMONEY_SETTINGS_LIMITS, type EastmoneySettings } from "@/config/eastmoneySettings";

const endpoint = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/eastmoney-settings`;

type Props = { open: boolean; onClose: () => void };

export default function EastmoneySettingsDrawer({ open, onClose }: Props) {
  const [form] = Form.useForm<EastmoneySettings>();
  const [token, setToken] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (!open) { setToken(""); setLoaded(false); setError(""); setSaved(false); form.resetFields(); } }, [open, form]);

  async function load() {
    if (!token.trim()) { setError("请输入管理令牌。"); return; }
    setBusy(true); setError(""); setSaved(false);
    try {
      const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${token.trim()}` }, cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 401 ? "管理令牌不正确。" : "读取失败，请检查管理权限和数据库。");
      const data = await response.json(); form.setFieldsValue(data.settings); setConfigured(data.configured); setLoaded(true);
    } catch (e) { setError(e instanceof Error ? e.message : "读取配置失败。"); }
    finally { setBusy(false); }
  }

  async function save(values: EastmoneySettings) {
    setBusy(true); setError(""); setSaved(false);
    try {
      const response = await fetch(endpoint, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token.trim()}` }, body: JSON.stringify(values) });
      if (!response.ok) throw new Error(response.status === 401 ? "管理令牌不正确。" : response.status === 400 ? "配置不完整或超出范围。" : "保存失败，请检查数据库。");
      const data = await response.json(); form.setFieldsValue(data.settings); setConfigured(true); setSaved(true);
    } catch (e) { setError(e instanceof Error ? e.message : "保存配置失败。"); }
    finally { setBusy(false); }
  }

  const input = (key: keyof EastmoneySettings) => <InputNumber min={EASTMONEY_SETTINGS_LIMITS[key].min} max={EASTMONEY_SETTINGS_LIMITS[key].max} precision={0} style={{ width: "100%" }} />;
  return <Drawer title="全局配置" width="min(520px, calc(100vw - 24px))" open={open} onClose={onClose} destroyOnClose>
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Typography.Text type="secondary">东方财富采集配置保存在 MySQL。保存后自动生效，已开始的操作按原设置完成。</Typography.Text>
      <Space.Compact style={{ width: "100%" }}>
        <Input.Password aria-label="管理令牌" placeholder="输入管理令牌" value={token} onChange={e => { setToken(e.target.value); setLoaded(false); setSaved(false); }} onPressEnter={() => void load()} autoComplete="off" />
        <Button onClick={() => void load()} loading={busy}>读取配置</Button>
      </Space.Compact>
      {error && <Alert type="error" showIcon message={error} />}
      {saved && <Alert type="success" showIcon message="配置已保存，将自动生效。" />}
      {loaded && <>
        {!configured && <Alert type="info" showIcon message="当前使用默认值，保存后写入数据库。" />}
        <Form form={form} layout="vertical" initialValues={EASTMONEY_SETTINGS_DEFAULTS} onFinish={save} requiredMark={false}>
          <Form.Item name="idleMs" label="Chrome 空闲关闭时间（毫秒）" extra="0 表示当前操作结束后立即关闭。" rules={[{ required: true, type: "number", min: 0, max: 3600000 }]}>{input("idleMs")}</Form.Item>
          <Form.Item name="pageConcurrency" label="浏览器页面并发数" extra="同一 Chrome 内同时执行的页面操作。" rules={[{ required: true, type: "number", min: 1, max: 8 }]}>{input("pageConcurrency")}</Form.Item>
          <Form.Item name="stockBatchSize" label="股票批次大小" extra="每批并发处理的股票数量。" rules={[{ required: true, type: "number", min: 1, max: 50 }]}>{input("stockBatchSize")}</Form.Item>
          <Form.Item name="queueTimeoutMs" label="浏览器排队超时（毫秒）" extra="仅计算等待操作槽位的时间。" rules={[{ required: true, type: "number", min: 1000, max: 3600000 }]}>{input("queueTimeoutMs")}</Form.Item>
          <Button type="primary" htmlType="submit" loading={busy} block>保存配置</Button>
        </Form>
      </>}
    </Space>
  </Drawer>;
}
