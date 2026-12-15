# -*- coding: utf-8 -*-
"""
腾讯云函数（SCF）OCR 中转 —— 解决智谱接口未返回 CORS 头导致浏览器无法直连的问题。

自 v2 起本函数**服务端持有密钥**：浏览器不再需要填写 Key，只需配置本函数 URL，
评委/访客打开页面即可直接识图。

部署步骤（约 5 分钟）：
1. 打开 https://console.cloud.tencent.com/scf ，地域选「广州」或「上海」。
2. 新建函数 → 「从头开始」→ 运行环境 Python 3.10 → 函数类型「事件函数」。
3. 把本文件全部内容粘贴进「函数代码」编辑框。
4. 填密钥（两种方式，任选其一）：
   a) 推荐：函数配置 → 环境变量 → 新增 ZHIPU_KEY = 你的智谱 Key（不要带 Bearer 前缀）；
   b) 或直接把 Key 填到下面 SERVER_KEY 的引号里。
5. 「函数 URL」处开启并复制地址（形如 https://xxxx.ap-guangzhou.tencentscf.com）。
6. 作品里打开「批量体检」→「识别密钥与中转地址」→ 只填中转地址 → 保存。

安全说明：
- 本文件（不含真实密钥）会随作品源码公开，所以密钥**不要**写在这里再上传；
  真实密钥请走环境变量，或只粘贴到腾讯云控制台的代码框里。
- 函数 URL 是公开的，建议在智谱控制台留意调用量；如需收紧，可把 CORS 的 * 换成作品域名。
"""
import json
import os
import ssl
import urllib.error
import urllib.request

UPSTREAM = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
TIMEOUT = 60

# 服务端密钥兜底：优先读环境变量 ZHIPU_KEY；也可把 Key 直接填在下方引号里
SERVER_KEY = os.environ.get("ZHIPU_KEY", "").strip()

CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
}


def _resp(code, body):
    headers = dict(CORS)
    headers["Content-Type"] = "application/json; charset=utf-8"
    if not isinstance(body, str):
        body = json.dumps(body, ensure_ascii=False)
    return {
        "statusCode": code,
        "headers": headers,
        "body": body,
        "isBase64Encoded": False,
    }


def _method(event):
    if event.get("httpMethod"):
        return str(event["httpMethod"]).upper()
    try:
        return str(event["requestContext"]["http"]["method"]).upper()
    except Exception:
        return "POST"


def _auth(event):
    for k, v in (event.get("headers") or {}).items():
        if str(k).lower() == "authorization":
            return str(v).strip()
    return ""


def _bearer(event):
    """优先用浏览器传来的 Key（便于个别用户自带额度），否则用服务端内置密钥。"""
    client = _auth(event)
    if client:
        return client if client.lower().startswith("bearer ") else "Bearer " + client
    if SERVER_KEY:
        return SERVER_KEY if SERVER_KEY.lower().startswith("bearer ") else "Bearer " + SERVER_KEY
    return ""


def main_handler(event, context):
    # 预检请求必须直接放行，否则浏览器不会发出正式请求
    if _method(event) == "OPTIONS":
        return {"statusCode": 204, "headers": CORS, "body": "", "isBase64Encoded": False}

    auth = _bearer(event)
    if not auth:
        return _resp(500, {"error": {"message": "服务端未配置密钥：请在函数环境变量 ZHIPU_KEY 填入智谱 Key 后重试"}})

    raw = event.get("body") or ""
    if event.get("isBase64Encoded"):
        import base64
        raw = base64.b64decode(raw).decode("utf-8", "ignore")

    try:
        payload = json.loads(raw) if raw else {}
    except Exception:
        return _resp(400, {"error": {"message": "请求体不是合法 JSON"}})
    if not payload.get("model"):
        return _resp(400, {"error": {"message": "缺少 model 字段"}})

    req = urllib.request.Request(
        UPSTREAM,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": auth},
        method="POST",
    )
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=ctx) as r:
            return _resp(r.status, r.read().decode("utf-8", "ignore"))
    except urllib.error.HTTPError as e:
        # 上游错误原样透传，前端据此决定是否切换通道
        return _resp(e.code, e.read().decode("utf-8", "ignore"))
    except Exception as e:
        return _resp(502, {"error": {"message": "上游不可达：%s" % e}})
