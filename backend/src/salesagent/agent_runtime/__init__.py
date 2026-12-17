"""Single agent with a state machine and typed tools. No provider-specific code.

Owns: agent_state, agent_run, tool_call.
"""

from salesagent.agent_runtime.runtime import SCHEMA, AgentReply, AgentRuntime

__all__ = ["SCHEMA", "AgentReply", "AgentRuntime"]
