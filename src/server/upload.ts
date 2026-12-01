import express, { type ErrorRequestHandler, type Request, type RequestHandler } from "express";
import { MAX_FILE_BYTES } from "../agents/files.js";

const tooBig: ErrorRequestHandler = (err, _req, res, next) => {
  if (err?.type !== "entity.too.large") return next(err);
  res.status(413).json({ error: `That file is bigger than ${MAX_FILE_BYTES / 1024 / 1024} MB` });
};

/**
 * For a route that takes one file: the file is the request's body, sent as
 * application/octet-stream, and its name is ?name=. No form parsing, so no extra package.
 */
export const fileBody: (RequestHandler | ErrorRequestHandler)[] = [
  express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES }),
  tooBig,
];

/** The uploaded bytes and the name they came with, or null when the request isn't an upload. */
export function uploaded(req: Request): { name: string; bytes: Buffer } | null {
  const name = String(req.query.name ?? "");
  return Buffer.isBuffer(req.body) && name ? { name, bytes: req.body } : null;
}

export const NOT_AN_UPLOAD = "Send the file as the request's body, with its name in ?name=";
