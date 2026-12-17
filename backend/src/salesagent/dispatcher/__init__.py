"""Executes policy-approved actions through channel adapters. Accepts only ApprovedAction."""

from salesagent.dispatcher.dispatch import ChannelAdapter, Dispatcher, DispatchResult, SendResult

__all__ = ["ChannelAdapter", "DispatchResult", "Dispatcher", "SendResult"]
