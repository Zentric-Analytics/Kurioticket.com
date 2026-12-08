import { NextResponse } from "next/server";
import { requireWebApiSession } from "@/lib/web-api-auth";
import { logSafeAuthDiagnostics } from "@/lib/auth-diagnostics";
import { getAdminEmails } from "@/lib/env";
import { getPrisma } from "@/lib/prisma";
import { isTrustedPreviewCompanyEmail } from "@/lib/previewTesterAccess";
import { isStagingEnvironment, withEnvironmentMetadata } from "@/lib/stagingSafety";
import { isProjectableAdminSecurityAudit } from "@/lib/adminSecurityAuditActivity";
import type { Prisma } from "@/generated/prisma/client";

type AdminRequest = Request & {
  headers: Headers;
};

export async function requireAdminApiSession() {
  const canonical = await requireWebApiSession();
  const session = canonical?.session;

  if (
    !session?.user?.id ||
    session.user.role !==
      "ADMIN" ||
    session.user.status !==
      "ACTIVE" ||
    !session.user
      .emailVerified ||
    !isConfiguredAdminEmail(
      session.user.email,
    )
  ) {
    logSafeAuthDiagnostics(
      "[admin:api-access-denied]",
      {
        email:
          session?.user?.email,
        role:
          session?.user?.role,
        status:
          session?.user?.status,
      },
    );

    return {
      response:
        NextResponse.json(
          {
            error:
              "Admin access required.",
          },
          {
            status: 403,
          },
        ),
    };
  }

  return { session, accountSession: canonical!.accountSession };
}

export function isProtectedAdminEmail(
  email?: string | null,
) {
  const normalizedEmail = email
    ?.toLowerCase()
    .trim();

  return Boolean(
    normalizedEmail &&
      getAdminEmails().includes(
        normalizedEmail,
      ) &&
      (!isStagingEnvironment() || isTrustedPreviewCompanyEmail(normalizedEmail)),
  );
}

export function isConfiguredAdminEmail(
  email?: string | null,
) {
  return isProtectedAdminEmail(
    email,
  );
}

export async function countActiveAdminsExcluding(
  userId: string,
) {
  return getPrisma().user.count({
    where: {
      id: {
        not: userId,
      },
      role: "ADMIN",
      status: "ACTIVE",
    },
  });
}

export async function writeAdminAuditLog(
  input: {
    adminUserId?:
      | string
      | null;
    adminEmail?:
      | string
      | null;
    action: string;
    targetType: string;
    targetId?:
      | string
      | null;
    targetEmail?:
      | string
      | null;
    metadata?: Record<
      string,
      unknown
    >;
    request?: AdminRequest;
  },
  store?: Pick<Prisma.TransactionClient, "adminAuditLog">,
) {
  try {
    await (store ?? getPrisma()).adminAuditLog.create(
      {
        data: {
          adminUserId:
            input.adminUserId ||
            undefined,

          adminEmail:
            input.adminEmail?.toLowerCase() ||
            "unknown-admin",

          action:
            input.action,

          targetType:
            input.targetType,

          targetId:
            input.targetId ||
            undefined,

          targetEmail:
            input.targetEmail?.toLowerCase() ||
            undefined,

          metadata:
            (input.adminUserId && isProjectableAdminSecurityAudit(input.action, input.targetType)
              ? withEnvironmentMetadata(input.metadata) : input.metadata || {}) as never,

          ipAddress:
            getRequestIp(
              input.request,
            ),

          userAgent:
            input.request?.headers.get(
              "user-agent",
            ) || undefined,
        },
      },
    );
    return true;
  } catch (error) {
    console.error(
      "[admin:audit-log]",
      error,
    );
    return false;
  }
}

export function getRequestIp(
  request?: AdminRequest,
) {
  return (
    request?.headers
      .get(
        "x-forwarded-for",
      )
      ?.split(",")[0]
      ?.trim() ||
    request?.headers.get(
      "x-real-ip",
    ) ||
    undefined
  );
}

export function parsePositiveInt(
  value: string | null,
  fallback: number,
  max = 100,
) {
  const parsed =
    Number(value);

  if (
    !Number.isFinite(
      parsed,
    ) ||
    parsed < 1
  ) {
    return fallback;
  }

  return Math.min(
    Math.floor(parsed),
    max,
  );
}
