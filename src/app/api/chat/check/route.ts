// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
import { NextResponse } from "next/server";
import { isAiAvailable, getAiModel } from "@/lib/ai-config";

export async function GET() {
  return NextResponse.json({ available: isAiAvailable(), model: getAiModel() });
}
