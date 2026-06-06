"use client";

import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { App } from "antd";

import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

const SUB2_IMAGE_GROUP_ID = 22;
const SUB2_CANVAS_KEY_NAME = "Infinite Canvas";

export function ClientRootInit({ children }: { children: ReactNode }) {
    const { message } = App.useApp();
    const handledConfigParams = useRef(false);
    const handledSub2Bridge = useRef(false);
    const pathname = usePathname();
    const hydrateUser = useUserStore((state) => state.hydrateUser);
    const clearSession = useUserStore((state) => state.clearSession);
    const loadPublicSettings = useConfigStore((state) => state.loadPublicSettings);
    const publicSettings = useConfigStore((state) => state.publicSettings);
    const config = useConfigStore((state) => state.config);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const isLoginPage = pathname === "/login" || pathname === "/admin/login";

    useEffect(() => {
        void loadPublicSettings();
    }, [loadPublicSettings]);

    useEffect(() => {
        const hasSub2Token = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("token");
        if (!isLoginPage && !hasSub2Token) void hydrateUser();
    }, [hydrateUser, isLoginPage]);


    useEffect(() => {
        if (config.baseUrl.trim().replace(/\/+$/, "") === "https://s.yingman.xyz/v1") {
            updateConfig("baseUrl", `${window.location.origin}/sub2-api`);
        }
    }, [config.baseUrl, updateConfig]);

    useEffect(() => {
        if (handledSub2Bridge.current) return;
        const searchParams = new URLSearchParams(window.location.search);
        const sub2Token = searchParams.get("token");
        if (!sub2Token) return;
        if (!publicSettings) return;
        handledSub2Bridge.current = true;
        clearSession();

        for (const key of ["token", "user_id", "theme", "lang", "ui_mode", "src_host", "src_url"]) {
            searchParams.delete(key);
        }
        window.history.replaceState(null, "", `${window.location.pathname}${searchParams.size ? `?${searchParams}` : ""}${window.location.hash}`);

        async function configureFromSub2() {
            if (!publicSettings?.modelChannel.allowCustomChannel) {
                openConfigDialog(false);
                message.error("Custom API channels are disabled by the admin.");
                return;
            }

            const headers = { Authorization: `Bearer ${sub2Token}` };
            const listResponse = await fetch("/sub2-api/keys?page=1&page_size=50&status=active", { headers });
            const listPayload = await listResponse.json();
            if (!listResponse.ok || listPayload?.code !== 0) throw new Error(listPayload?.msg || "Failed to read Sub2 API keys");

            type Sub2ApiKey = { name?: string; key?: string; status?: string; group_id?: number | null };
            const keys: Sub2ApiKey[] = Array.isArray(listPayload.data?.items) ? listPayload.data.items : [];
            let apiKey = keys.find((item) => item.status === "active" && item.name === SUB2_CANVAS_KEY_NAME && item.group_id === SUB2_IMAGE_GROUP_ID && item.key)?.key;
            if (!apiKey) {
                apiKey = keys.find((item) => item.status === "active" && item.group_id === SUB2_IMAGE_GROUP_ID && item.key)?.key;
            }
            if (!apiKey) {
                const createResponse = await fetch("/sub2-api/keys", {
                    method: "POST",
                    headers: {
                        ...headers,
                        "Content-Type": "application/json",
                        "Idempotency-Key": "infinite-canvas-image-key-v1",
                    },
                    body: JSON.stringify({ name: SUB2_CANVAS_KEY_NAME, group_id: SUB2_IMAGE_GROUP_ID }),
                });
                const createPayload = await createResponse.json();
                if (!createResponse.ok || createPayload?.code !== 0) throw new Error(createPayload?.msg || "Failed to create a Sub2 API key");
                apiKey = createPayload.data?.key;
            }
            if (!apiKey) throw new Error("No usable Sub2 API key was returned");

            updateConfig("channelMode", "local");
            updateConfig("baseUrl", `${window.location.origin}/sub2-api`);
            updateConfig("apiKey", apiKey);
            message.success("Canvas is using your Sub2 image API key.");
        }

        void configureFromSub2().catch((error) => {
            console.error(error);
            openConfigDialog(false);
            message.error(error instanceof Error ? error.message : "Failed to configure Sub2 API key");
        });
    }, [clearSession, message, openConfigDialog, publicSettings, updateConfig]);

    useEffect(() => {
        if (handledConfigParams.current) return;
        const searchParams = new URLSearchParams(window.location.search);
        const baseUrl = searchParams.get("baseUrl") || searchParams.get("baseurl");
        const apiKey = searchParams.get("apiKey") || searchParams.get("apikey");
        if (!baseUrl && !apiKey) return;
        if (!publicSettings) return;
        handledConfigParams.current = true;
        searchParams.delete("baseUrl");
        searchParams.delete("baseurl");
        searchParams.delete("apiKey");
        searchParams.delete("apikey");
        window.history.replaceState(null, "", `${window.location.pathname}${searchParams.size ? `?${searchParams}` : ""}${window.location.hash}`);
        if (!publicSettings.modelChannel.allowCustomChannel) {
            openConfigDialog(false);
            message.error("后台未允许用户自定义渠道，请联系管理员进行配置");
            return;
        }
        updateConfig("channelMode", "local");
        if (baseUrl) updateConfig("baseUrl", baseUrl);
        if (apiKey) updateConfig("apiKey", apiKey);
        openConfigDialog(false);
    }, [message, openConfigDialog, publicSettings, updateConfig]);

    return <>{children}</>;
}
