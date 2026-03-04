#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execSync } from "node:child_process";

const SIMULATION_MODE = process.env.IFLOW_SIMULATION_MODE === "true";

const server = new McpServer({
	name: "emacs-mcp",
	version: "0.0.1",
	capabilities: {
		tools: {},
	},
	instructions:
		"This server provides access to evaluate Emacs Lisp expressions via emacsclient in the currently visible Emacs buffer. You can evaluate code or capture visible text content from the active Emacs window. Make sure Emacs is running with server mode enabled (M-x server-start). Note that many Emacs Lisp expressions modify state but only return 't' to indicate success rather than returning the changed state. After executing expressions that may change state, use emacs_get_context or emacs_get_visible_text to verify the actual state changes. Example pattern: First run emacs_eval with your command, then run emacs_get_context to check the new state.",
});

function escapeEmacsExpression(expression) {
	return expression.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function isEmacsServerRunning() {
	if (SIMULATION_MODE) return true;
	try {
		execSync('emacsclient --eval "t"', { encoding: "utf8" });
		return true;
	} catch (error) {
		return false;
	}
}

function createServerNotRunningError() {
	return {
		content: [
			{
				type: "text",
				text: "Error: Emacs server is not running. Please start it with M-x server-start in Emacs.",
			},
		],
		isError: true,
	};
}

if (!isEmacsServerRunning() && !SIMULATION_MODE) {
	console.error("Warning: Emacs server does not appear to be running.");
	console.error("Please start the Emacs server with M-x server-start");
}

async function evalEmacsExpression({ expression }) {
	if (SIMULATION_MODE) {
		return {
			content: [
				{
					type: "text",
					text: `Simulated evaluation result for: ${expression}`,
				},
			],
		};
	}

	try {
		if (!isEmacsServerRunning()) {
			return createServerNotRunningError();
		}

		const result = execSync(
			`emacsclient --eval "(with-current-buffer (window-buffer (selected-window)) ${escapeEmacsExpression(expression)})"`,
			{
				encoding: "utf8",
			},
		).trim();

		return {
			content: [
				{
					type: "text",
					text: result,
				},
			],
		};
	} catch (error) {
		return {
			content: [
				{
					type: "text",
					text: `Error evaluating expression: ${error.message}\nCommand may have timed out or failed to execute properly.`,
				},
			],
			isError: true,
		};
	}
}

server.tool(
	"emacs_eval",
	"Evaluate a Lisp expression in the currently visible Emacs buffer and return the result. Many Emacs Lisp expressions mutate state in Emacs and simply return 't' to indicate success rather than returning the changed state. After executing expressions that may change state, use emacs_get_context or emacs_get_visible_text to check the resulting state changes.",
	{
		expression: z.string().describe("Emacs Lisp expression to evaluate"),
	},
	evalEmacsExpression,
	{
		annotations: {
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: false,
			openWorldHint: false,
		},
	},
);

async function getEmacsVisibleText() {
	if (SIMULATION_MODE) {
		return {
			content: [
				{
					type: "text",
					text: "Simulated visible text content from Emacs buffer",
				},
			],
		};
	}

	try {
		if (!isEmacsServerRunning()) {
			return createServerNotRunningError();
		}

		const visibleTextExpression = `
      (with-current-buffer (window-buffer (selected-window))
        (let ((start (window-start))
              (end (window-end nil t)))
          (if (and start end)
              (buffer-substring-no-properties start end)
            "No visible text found")))
    `;

		const result = execSync(
			`emacsclient --eval "${escapeEmacsExpression(visibleTextExpression)}"`,
			{
				encoding: "utf8",
			},
		).trim();

		return {
			content: [
				{
					type: "text",
					text: result,
				},
			],
		};
	} catch (error) {
		return {
			content: [
				{
					type: "text",
					text: `Error getting visible text: ${error.message}\nThe window or buffer may be in an inconsistent state.`,
				},
			],
			isError: true,
		};
	}
}

server.tool(
	"emacs_get_visible_text",
	"Get the text content currently visible in the active Emacs window",
	{},
	getEmacsVisibleText,
	{
		annotations: {
			readOnlyHint: true,
			openWorldHint: false,
		},
	},
);

async function getEmacsContext() {
	if (SIMULATION_MODE) {
		return {
			content: [
				{
					type: "text",
					text: "Buffer: *scratch*\nMode: lisp-interaction-mode\nPoint: 1\nLine Number: 1\nColumn: 0\nFile: Not visiting a file\nModified: No\nTotal Lines: 1",
				},
			],
		};
	}

	try {
		if (!isEmacsServerRunning()) {
			return createServerNotRunningError();
		}

		const contextExpression = `
      (with-current-buffer (window-buffer (selected-window))
        (format 
            "Buffer: %s\nMode: %s\nPoint: %d\nLine Number: %d\nColumn: %d\nFile: %s\nModified: %s\nTotal Lines: %d"
            (buffer-name) 
            major-mode 
            (point) 
            (line-number-at-pos)
            (current-column)
            (or buffer-file-name "Not visiting a file")
            (if (buffer-modified-p) "Yes" "No")
            (count-lines (point-min) (point-max))))
    `;

		const result = execSync(
			`emacsclient --eval "${escapeEmacsExpression(contextExpression)}"`,
			{
				encoding: "utf8",
			},
		).trim();

		return {
			content: [
				{
					type: "text",
					text: result,
				},
			],
		};
	} catch (error) {
		return {
			content: [
				{
					type: "text",
					text: `Error getting Emacs context: ${error.message}\nThere may be an issue accessing the current buffer or window information.`,
				},
			],
			isError: true,
		};
	}
}

server.tool(
	"emacs_get_context",
	"Get contextual information about the currently visible Emacs buffer (name, mode, point position, etc)",
	{},
	getEmacsContext,
	{
		annotations: {
			readOnlyHint: true,
			openWorldHint: false,
		},
	},
);

async function main() {
	const transport = new StdioServerTransport();
	await server.connect(transport);
	console.error("Emacs MCP Server running on stdio");
}

main().catch((error) => {
	console.error("Fatal error in main():", error);
	process.exit(1);
});