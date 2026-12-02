import type { NextApiRequest, NextApiResponse } from 'next';
import { validateEastmoneySettings } from '@/config/eastmoneySettings';
import { checkAdminAuthorization } from '@/services/adminAuthorization';
import { readEastmoneySettings, saveEastmoneySettings } from '@/services/eastmoneyConfig';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const authorization = checkAdminAuthorization(req.headers.authorization, process.env.STOCK_ADMIN_TOKEN);
  if (!authorization.ok) return res.status(authorization.status).json({ message: authorization.message });
  if (req.method === 'GET') {
    try { return res.status(200).json(await readEastmoneySettings()); }
    catch { return res.status(500).json({ message: '无法读取全局配置，请检查数据库。' }); }
  }
  if (req.method === 'PUT') {
    const settings = validateEastmoneySettings(req.body);
    if (!settings) return res.status(400).json({ message: '配置不完整或超出允许范围。' });
    try { await saveEastmoneySettings(settings); return res.status(200).json({ settings, configured: true }); }
    catch { return res.status(500).json({ message: '无法保存全局配置，请检查数据库。' }); }
  }
  res.setHeader('Allow', ['GET', 'PUT']);
  return res.status(405).json({ message: 'Method not allowed.' });
}
