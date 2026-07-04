chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id || !tab.url?.includes("docs.google.com/document/")) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE" });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
    await chrome.tabs.sendMessage(tab.id, { type: "TOGGLE" });
  }
});
