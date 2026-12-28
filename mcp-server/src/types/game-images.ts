import { z } from "zod";

export const ImageRequestSchema = z
  .object({
    server: z.enum(["ja", "global"]),
    kind: z.enum(["support_card", "trainee", "training_type"]),
    catalog_id: z.string().regex(/^\d{1,12}$/),
    variant: z.enum(["thumbnail", "card", "icon", "portrait", "preview"]),
  })
  .strict()
  .superRefine((request, context) => {
    const variantMatches =
      request.kind === "support_card"
        ? request.variant === "preview" ||
          request.variant === "thumbnail" ||
          request.variant === "card" ||
          request.variant === "portrait"
        : request.kind === "training_type"
          ? request.variant === "icon"
          : request.variant === "icon" || request.variant === "portrait" || request.variant === "preview";
    if (!variantMatches)
      context.addIssue({
        code: "custom",
        message: "The requested art variant does not match its catalog kind.",
      });
  });

export type ImageRequest = z.infer<typeof ImageRequestSchema>;
export type ImagePayload = {
  assets: Array<{
    key: string;
    status: "available" | "missing" | "unresolved" | "unavailable";
    source_server?: "ja";
    mime_type?: string;
    width?: number;
    height?: number;
    sha256?: string;
    data_base64?: string;
    reason?: string;
  }>;
  next_offset: number;
  has_more: boolean;
  requested: number;
};
