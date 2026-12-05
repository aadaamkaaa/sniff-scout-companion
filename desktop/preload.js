"use strict";
const { contextBridge, ipcRenderer } = require("electron");
const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld("terrier", {
  getState: call("getState"),
  hide: call("hide"),
  endShift: call("endShift"),
  wakeUp: call("wakeUp"),
  setQuiet: call("setQuiet"),
  exportReport: call("exportReport"),
  setLocation: call("setLocation"),
  saveJournal: call("saveJournal"),
  answerCable: call("answerCable"),
  dismissPending: call("dismissPending"),
  setupArea: call("setupArea"),
  setAutoStart: call("setAutoStart"),
  openLocationSettings: call("openLocationSettings"),
  refresh: call("refresh"),
  addNote: call("addNote"),
  approveTask: call("approveTask"),
  syncNow: call("syncNow"),
  askSwitch: call("askSwitch"),
  startHunt: call("startHunt"),
  stopHunt: call("stopHunt"),
  scanNetwork: call("scanNetwork"),
  stopNetworkScan: call("stopNetworkScan"),
  nameMapPlace: call("nameMapPlace"),
  onState: (cb) => ipcRenderer.on("state", (_e, s) => cb(s)),
});
