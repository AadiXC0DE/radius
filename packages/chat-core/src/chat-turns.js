export function isSteeringUserMessage(message) {
    return (message.role === 'user' &&
        message.metadata?.delivery === 'steer');
}
export function getActiveUserTurnIndex(messages) {
    const userTurnCount = messages.filter((message) => message.role === 'user' && !isSteeringUserMessage(message)).length;
    return userTurnCount > 0 ? userTurnCount - 1 : null;
}
