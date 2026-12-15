# -*- coding: utf-8 -*-
"""
腾讯云函数（SCF）OCR 中转 —— 解决智谱接口未返回 CORS 头导致浏览器无法直连的问题。

部署步骤（约 10 分钟）：
1. 打开 https://console.cloud.tencent.com/scf ，地域选「广州」或「上海」。
2. 新建函数 → 选「从头开始」→ 运行环境 Python 3.10 → 函数类型「事件函数」。
3. 把本文件全部内容粘贴进「函数代码」编辑框，保存。
4. 触发器管理 → 添加触发器 → 选「API 网关触发器」→ 请求方法勾选 ANY（或 POST+OPTIONS）
   → 关闭「集成响应」的默认值，选择「**开启集成响应**」（否则云函数无法自定义 CORS 头）。
5. 保存后复制「访问路径」（形如 https://xxxx.apigw.tencentcs.com/release/ocr ）。
6. 打开作品的「配置识别密钥」，把该地址粘贴进「中转地址」，并填入智谱 API Key，保存。

前端行为：配置了中转地址就优先走它；失败自动退硅基流动、本机代理、官方直连。
安全：本函数不保存任何密钥，Authorization 头由浏览器原样透传，函数只做转发。
"""
import json
import ssl
import urllib.error
import urllib.request

UPSTREAM = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
TIMEOUT = 60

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
            return v
    return ""


def main_handler(event, context):
    # 预检请求必须直接放行，否则浏览器不会发出正式请求
    if _method(event) == "OPTIONS":
        return {"statusCode": 204, "headers": CORS, "body": "", "isBase64Encoded": False}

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
        headers={"Content-Type": "application/json", "Authorization": _auth(event)},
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
