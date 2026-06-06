import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 300;

type RouteContext = {
    params: Promise<{ path: string[] }>;
};

const DEFAULT_SUB2_BASE_URL = "https://s.yingman.xyz";
const DEFAULT_IMAGE_RESPONSES_MODEL = "gpt-5.4";

type ImageGenerationRequest = {
    model?: string;
    prompt?: string;
    n?: number;
    quality?: string;
    size?: string;
    output_format?: string;
};

type ResponsesImageItem = {
    type?: string;
    result?: string;
    b64_json?: string;
    revised_prompt?: string;
};

type ResponsesImagePayload = {
    output?: ResponsesImageItem[];
};

function proxyHeaders(request: NextRequest) {
    const headers = new Headers();
    const authorization = request.headers.get("authorization");
    const contentType = request.headers.get("content-type");
    const idempotencyKey = request.headers.get("idempotency-key");
    if (authorization) headers.set("authorization", authorization);
    if (contentType) headers.set("content-type", contentType);
    if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
    return headers;
}

function responseHeaders(response: Response) {
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    headers.delete("transfer-encoding");
    return headers;
}

function isImageGenerationsRequest(path: string[], method: string) {
    return method === "POST" && path.length === 3 && path[0] === "v1" && path[1] === "images" && path[2] === "generations";
}

function buildResponsesImageRequest(body: ImageGenerationRequest) {
    const imageTool: Record<string, unknown> = {
        type: "image_generation",
        model: body.model || "gpt-image-2",
    };
    if (body.size) imageTool.size = body.size;
    if (body.output_format) imageTool.output_format = body.output_format;
    if (body.quality && body.quality !== "auto") imageTool.quality = body.quality;

    return {
        model: process.env.SUB2_IMAGE_RESPONSES_MODEL || DEFAULT_IMAGE_RESPONSES_MODEL,
        input: body.prompt || "Generate an image.",
        stream: false,
        tools: [imageTool],
        tool_choice: { type: "image_generation" },
    };
}

function extractResponsesImages(payload: ResponsesImagePayload) {
    return (payload.output || [])
        .filter((item) => item?.type === "image_generation_call")
        .map((item) => ({
            b64_json: item.result || item.b64_json || "",
            revised_prompt: item.revised_prompt,
        }))
        .filter((item) => item.b64_json);
}

async function proxyImageGenerationViaResponses(request: NextRequest, cleanBaseUrl: string) {
    const body = (await request.json()) as ImageGenerationRequest;
    const response = await fetch(`${cleanBaseUrl}/v1/responses`, {
        method: "POST",
        headers: proxyHeaders(request),
        body: JSON.stringify(buildResponsesImageRequest(body)),
        redirect: "manual",
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) {
        return Response.json(payload || { error: { message: "Sub2 image bridge failed" } }, { status: response.status || 502, headers: responseHeaders(response) });
    }

    const data = extractResponsesImages(payload as ResponsesImagePayload);
    if (!data.length) {
        return Response.json({ error: { message: "No image returned from responses bridge" } }, { status: 502 });
    }

    return Response.json({ created: Math.floor(Date.now() / 1000), data }, { headers: responseHeaders(response) });
}

async function proxy(request: NextRequest, context: RouteContext) {
    const { path } = await context.params;
    const baseUrl = process.env.SUB2_BASE_URL || DEFAULT_SUB2_BASE_URL;
    const cleanBaseUrl = baseUrl.replace(/\/$/, "");
    const encodedPath = path.map(encodeURIComponent);
    const targetPath = encodedPath[0] === "v1" ? `/v1/${encodedPath.slice(1).join("/")}` : `/api/v1/${encodedPath.join("/")}`;
    const target = `${cleanBaseUrl}${targetPath}${request.nextUrl.search}`;
    const hasBody = request.method !== "GET" && request.method !== "HEAD";

    try {
        if (isImageGenerationsRequest(encodedPath, request.method)) {
            return await proxyImageGenerationViaResponses(request, cleanBaseUrl);
        }

        const response = await fetch(target, {
            method: request.method,
            headers: proxyHeaders(request),
            body: hasBody ? request.body : undefined,
            duplex: hasBody ? "half" : undefined,
            redirect: "manual",
        } as RequestInit & { duplex?: "half" });

        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: responseHeaders(response),
        });
    } catch (error) {
        console.error("Failed to proxy Sub2 request", target, error);
        return Response.json({ code: 1, data: null, msg: "Failed to proxy Sub2 API" }, { status: 502 });
    }
}

export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
