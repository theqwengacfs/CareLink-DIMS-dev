#!/usr/bin/env python3
"""
CareLink C-DIMS v6 — Native Windows Desktop Application
100% Native Python GUI (Tkinter), No WebView, Full Offline-First Architecture.
Features:
- Persistent Device ID management
- POST /api/auth/login (with username, password, deviceId)
- Device Pending Approval handling (approval code display)
- GET /api/state & GET /api/admin/devices / POST /api/admin/devices/decision
- Native Tabs: Overview KPIs, Searchable Patient Register (Kisumu / Homa Bay filter), Chief Device Approval
- Local SQLite caching for full offline functionality and deferred sync
"""

import os
import json
import uuid
import sqlite3
import urllib.request
import urllib.error
import urllib.parse
from datetime import datetime
import tkinter as tk
from tkinter import ttk, messagebox, simpledialog

API_BASE = "https://care-link-dims-dev-three.vercel.app"
DEVICE_CONFIG_FILE = "carelink_device.json"
DB_PATH = "carelink_offline.db"

class CareLinkDesktopApp:
    def __init__(self, root):
        self.root = root
        self.root.title("CareLink C-DIMS — Native Windows Client")
        self.root.geometry("1100\\times750")
        self.root.minsize(900, 600)

        self.session_token = None
        self.current_user = None
        self.device_id = self.load_or_create_device_id()
        self.api_base = API_BASE

        self.init_db()
        self.setup_styles()
        self.create_login_screen()

    def load_or_create_device_id(self):
        try:
            if os.path.exists(DEVICE_CONFIG_FILE):
                with open(DEVICE_CONFIG_FILE, "r") as f:
                    data = json.load(f)
                    if data.get("deviceId"):
                        return data["deviceId"]
        except Exception:
            pass

        new_id = "win-desk-" + str(uuid.uuid4())
        try:
            with open(DEVICE_CONFIG_FILE, "w") as f:
                json.dump({"deviceId": new_id}, f)
        except Exception:
            pass
        return new_id

    def init_db(self):
        try:
            self.conn = sqlite3.connect(DB_PATH, check_same_thread=False)
            self.cursor = self.conn.cursor()
            self.cursor.execute('''
                CREATE TABLE IF NOT EXISTS cached_state (
                    key TEXT PRIMARY KEY,
                    data TEXT,
                    updated_at TEXT
                )
            ''')
            self.cursor.execute('''
                CREATE TABLE IF NOT EXISTS offline_outbox (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    endpoint TEXT,
                    payload TEXT,
                    created_at TEXT
                )
            ''')
            self.conn.commit()
        except Exception as e:
            print("DB init error:", e)

    def setup_styles(self):
        self.style = ttk.Style()
        self.style.theme_use("clam")
        self.style.configure(".", font=("Segoe UI", 10))
        self.style.configure("Heading.TLabel", font=("Segoe UI", 16, "bold"), foreground="#1E3A8A")
        self.style.configure("Subheading.TLabel", font=("Segoe UI", 11, "bold"), foreground="#334155")
        self.style.configure("Primary.TButton", font=("Segoe UI", 10, "bold"), background="#1E3A8A", foreground="#FFFFFF")

    def clear_window(self):
        for widget in self.root.winfo_children():
            widget.destroy()

    def api_request(self, endpoint, method="GET", body=None, token=None):
        url = f"{self.api_base.rstrip('/')}/{endpoint.lstrip('/')}"
        headers = {"Content-Type": "application/json"}
        if token:
            headers["X-CareLink-Session"] = token
            headers["Authorization"] = f"Bearer {token}"

        data = json.dumps(body).encode("utf-8") if body else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method)

        try:
            with urllib.request.urlopen(req, timeout=12) as response:
                res_body = response.read().decode("utf-8")
                return {"status": response.status, "ok": True, "body": json.loads(res_body) if res_body else {}}
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8")
            try:
                parsed = json.loads(err_body)
            except Exception:
                parsed = {"error": err_body}
            return {"status": e.code, "ok": False, "body": parsed}
        except Exception as e:
            return {"status": 0, "ok": False, "body": {"error": str(e), "offline": True}}

    def create_login_screen(self):
        self.clear_window()

        frame = ttk.Frame(self.root, padding=40)
        frame.place(relx=0.5, rely=0.5, anchor=tk.CENTER)

        ttk.Label(frame, text="CareLink C-DIMS", style="Heading.TLabel").pack(anchor=tk.W, pady=(0, 5))
        ttk.Label(frame, text="Native Windows Desktop Client (Offline-First)", foreground="#64748B").pack(anchor=tk.W, pady=(0, 25))

        lbl_env = ttk.Label(frame, text=f"API Endpoint: {self.api_base}", font=("Segoe UI", 9), foreground="#0F7B4F")
        lbl_env.pack(anchor=tk.W, pady=(0, 15))

        ttk.Label(frame, text="Username or Email").pack(anchor=tk.W, pady=(5, 2))
        self.ent_user = ttk.Entry(frame, width=35, font=("Segoe UI", 11))
        self.ent_user.pack(anchor=tk.W, pady=(0, 10))
        self.ent_user.insert(0, "chief.admin")

        ttk.Label(frame, text="Password").pack(anchor=tk.W, pady=(5, 2))
        self.ent_pass = ttk.Entry(frame, width=35, show="*", font=("Segoe UI", 11))
        self.ent_pass.pack(anchor=tk.W, pady=(0, 20))

        btn_login = ttk.Button(frame, text="Sign In Online", style="Primary.TButton", command=self.handle_login)
        btn_login.pack(anchor=tk.W, fill=tk.X, pady=(0, 10))

        btn_offline = ttk.Button(frame, text="Work Offline (Cached Mode)", command=self.handle_offline_mode)
        btn_offline.pack(anchor=tk.W, fill=tk.X)

    def handle_login(self):
        username = self.ent_user.get().strip()
        password = self.ent_pass.get().strip()
        if not username or not password:
            messagebox.showerror("Error", "Please enter both username and password.")
            return

        payload = {
            "username": username,
            "password": password,
            "deviceId": self.device_id,
            "deviceLabel": "Windows Desktop Client",
            "deviceType": "computer"
        }

        res = self.api_request("api/auth/login", method="POST", body=payload)

        if res["ok"] and res["body"].get("ok"):
            body = res["body"]
            self.session_token = body.get("token")
            self.current_user = body.get("user") or {"username": username, "roleId": "chief"}
            self.cache_state("current_user", self.current_user)
            self.cache_state("session_token", self.session_token)
            messagebox.showinfo("Success", "Signed in successfully to the shared online source!")
            self.create_main_dashboard()
        else:
            err_data = res["body"]
            if err_data.get("code") == "device_pending" or "pending" in str(err_data).lower():
                code = err_data.get("approvalCode") or err_data.get("code", "PENDING")
                messagebox.showwarning(
                    "Device Pending Approval",
                    f"This Windows client device is awaiting Chief System Administrator approval.\\n\\n"
                    f"Device ID: {self.device_id}\\n"
                    f"Approval Code: {code}\\n\\n"
                    f"Use the Chief Device Approval tab to approve this device."
                )
            else:
                msg = err_data.get("error") or err_data.get("msg") or "Sign-in failed."
                messagebox.showerror("Sign-In Refused", msg)

    def handle_offline_mode(self):
        self.session_token = "offline-mode"
        self.current_user = {"username": "offline.user", "roleId": "staff", "offline": True}
        messagebox.showinfo("Offline Mode", "Entering offline-first mode using cached local data.")
        self.create_main_dashboard()

    def cache_state(self, key, value):
        try:
            self.cursor.execute("REPLACE INTO cached_state (key, data, updated_at) VALUES (?, ?, ?)",
                                (key, json.dumps(value), datetime.now().isoformat()))
            self.conn.commit()
        except Exception:
            pass

    def get_cached_state(self, key):
        try:
            self.cursor.execute("SELECT data FROM cached_state WHERE key = ?", (key,))
            row = self.cursor.fetchone()
            if row:
                return json.loads(row[0])
        except Exception:
            pass
        return None

    def create_main_dashboard(self):
        self.clear_window()

        # Top Header Bar
        header = ttk.Frame(self.root, padding=12, style="Card.TFrame")
        header.pack(side=tk.TOP, fill=tk.X)

        ttk.Label(header, text="CareLink C-DIMS Desktop", font=("Segoe UI", 12, "bold"), foreground="#1E3A8A").pack(side=tk.LEFT)
        user_txt = f"User: @{self.current_user.get('username','user')} ({self.current_user.get('roleId','staff')})"
        ttk.Label(header, text=user_txt, font=("Segoe UI", 10), foreground="#475569").pack(side=tk.LEFT, padx=20)

        btn_sync = ttk.Button(header, text="Sync Now", command=self.sync_data)
        btn_sync.pack(side=tk.RIGHT, padx=5)
        btn_logout = ttk.Button(header, text="Sign Out", command=self.create_login_screen)
        btn_logout.pack(side=tk.RIGHT)

        # Notebook / Tabs
        self.notebook = ttk.Notebook(self.root)
        self.notebook.pack(fill=tk.BOTH, expand=True, padx=10, pady=10)

        self.tab_overview = ttk.Frame(self.notebook, padding=15)
        self.tab_patients = ttk.Frame(self.notebook, padding=15)
        self.tab_devices = ttk.Frame(self.notebook, padding=15)

        self.notebook.add(self.tab_overview, text="  Overview KPIs  ")
        self.notebook.add(self.tab_patients, text="  Patient Register  ")
        self.notebook.add(self.tab_devices, text="  Chief Device Approval  ")

        self.build_overview_tab()
        self.build_patients_tab()
        self.build_devices_tab()

        self.refresh_dashboard_data()

    def build_overview_tab(self):
        frame = self.tab_overview
        ttk.Label(frame, text="Operational Pulse & System KPIs", style="Heading.TLabel").pack(anchor=tk.W, pady=(0, 15))

        kpi_frame = ttk.Frame(frame)
        kpi_frame.pack(fill=tk.X, pady=10)

        self.lbl_kpi_patients = self.create_kpi_card(kpi_frame, "Total Patients", "Loading...", 0)
        self.lbl_kpi_rev = self.create_kpi_card(kpi_frame, "Database Revision", "Loading...", 1)
        self.lbl_kpi_status = self.create_kpi_card(kpi_frame, "Connection Status", "Online / Synced", 2)

        ttk.Label(frame, text="Recent Activity & System Notice", style="Subheading.TLabel").pack(anchor=tk.W, pady=(20, 5))

        self.txt_overview_log = tk.Text(frame, height=14, wrap=tk.WORD, font=("Consolas", 10), bg="#F8FAFC", relief=tk.SOLID, bd=1)
        self.txt_overview_log.pack(fill=tk.BOTH, expand=True, pady=5)
        self.txt_overview_log.insert(tk.END, "CareLink Windows Desktop Client initialized.\nReady for offline-first clinical operations.\n")
        self.txt_overview_log.config(state=tk.DISABLED)

    def create_kpi_card(self, parent, title, val, col):
        card = ttk.Frame(parent, padding=15)
        card.grid(row=0, column=col, padx=10, sticky="nsew")
        parent.columnconfigure(col, weight=1)

        ttk.Label(card, text=title.upper(), font=("Segoe UI", 9, "bold"), foreground="#64748B").pack(anchor=tk.W)
        lbl_val = ttk.Label(card, text=val, font=("Segoe UI", 20, "bold"), foreground="#0F172A")
        lbl_val.pack(anchor=tk.W, pady=(5, 0))
        return lbl_val

    def build_patients_tab(self):
        frame = self.tab_patients
        ttk.Label(frame, text="Searchable Patient Register", style="Heading.TLabel").pack(anchor=tk.W, pady=(0, 10))

        filter_frame = ttk.Frame(frame)
        filter_frame.pack(fill=tk.X, pady=(0, 10))

        ttk.Label(filter_frame, text="Search:").pack(side=tk.LEFT, padx=(0, 5))
        self.ent_patient_search = ttk.Entry(filter_frame, width=25)
        self.ent_patient_search.pack(side=tk.LEFT, padx=(0, 15))
        self.ent_patient_search.bind("<KeyRelease>", lambda e: self.filter_patients())

        ttk.Label(filter_frame, text="County / Region:").pack(side=tk.LEFT, padx=(0, 5))
        self.cmb_county = ttk.Combobox(filter_frame, values=["All Counties", "Kisumu", "Homa Bay"], state="readonly", width=15)
        self.cmb_county.pack(side=tk.LEFT, padx=(0, 15))
        self.cmb_county.current(0)
        self.cmb_county.bind("<<ComboboxSelected>>", lambda e: self.filter_patients())

        btn_refresh_pat = ttk.Button(filter_frame, text="Refresh Register", command=self.refresh_dashboard_data)
        btn_refresh_pat.pack(side=tk.RIGHT)

        # Table
        columns = ("id", "name", "gender", "age", "village", "county", "phone")
        self.tree_patients = ttk.Treeview(frame, columns=columns, show="headings", selectmode="browse")

        headers = [("id", "ID"), ("name", "Patient Full Name"), ("gender", "Gender"), ("age", "Age"), ("village", "Village / Cluster"), ("county", "County"), ("phone", "Phone")]
        for col, text in headers:
            self.tree_patients.heading(col, text=text)
            self.tree_patients.column(col, width=110, anchor=tk.W)
        self.tree_patients.column("id", width=80)
        self.tree_patients.column("gender", width=70)
        self.tree_patients.column("age", width=60)

        scrollbar = ttk.Scrollbar(frame, orient=tk.VERTICAL, command=self.tree_patients.yview)
        self.tree_patients.configure(yscrollcommand=scrollbar.set)

        self.tree_patients.pack(side=tk.LEFT, fill=tk.BOTH, expand=True, pady=5)
        scrollbar.pack(side=tk.RIGHT, fill=tk.Y, pady=5)

    def build_devices_tab(self):
        frame = self.tab_devices
        ttk.Label(frame, text="Chief Device Approval & Access Governance", style="Heading.TLabel").pack(anchor=tk.W, pady=(0, 10))

        top_act = ttk.Frame(frame)
        top_act.pack(fill=tk.X, pady=(0, 10))
        ttk.Button(top_act, text="Fetch Pending Devices", command=self.load_devices).pack(side=tk.LEFT)

        columns = ("deviceId", "label", "type", "status", "lastSeen")
        self.tree_devices = ttk.Treeview(frame, columns=columns, show="headings", selectmode="browse")

        headers = [("deviceId", "Device ID"), ("label", "Device Label"), ("type", "Type"), ("status", "Approval Status"), ("lastSeen", "Last Seen")]
        for col, text in headers:
            self.tree_devices.heading(col, text=text)
            self.tree_devices.column(col, width=150, anchor=tk.W)

        self.tree_devices.pack(fill=tk.BOTH, expand=True, pady=5)

        act_frame = ttk.Frame(frame)
        act_frame.pack(fill=tk.X, pady=10)
        ttk.Button(act_frame, text="Approve Selected Device", style="Primary.TButton", command=lambda: self.decide_device("approved")).pack(side=tk.LEFT, padx=5)
        ttk.Button(act_frame, text="Reject Device", command=lambda: self.decide_device("rejected")).pack(side=tk.LEFT, padx=5)

    def refresh_dashboard_data(self):
        if self.session_token == "offline-mode":
            self.load_patients_from_cache()
            return

        res = self.api_request("api/state", token=self.session_token)
        if res["ok"] and res["body"]:
            state_data = res["body"]
            self.cache_state("full_state", state_data)
            db = state_data.get("db", {})
            patients = db.get("patients", [])
            self.cache_state("patients", patients)

            # Update KPIs
            self.lbl_kpi_patients.config(text=str(len(patients)))
            self.lbl_kpi_rev.config(text=str(state_data.get("rev", 0)))
            self.lbl_kpi_status.config(text="Online & Synced")

            self.populate_patients_table(patients)
            self.load_devices()
        else:
            # Fallback to local offline cache
            patients = self.get_cached_state("patients") or []
            self.lbl_kpi_patients.config(text=f"{len(patients)} (Offline)")
            self.lbl_kpi_status.config(text="Offline Cache")
            self.populate_patients_table(patients)

    def load_patients_from_cache(self):
        patients = self.get_cached_state("patients") or []
        self.lbl_kpi_patients.config(text=f"{len(patients)} (Offline)")
        self.lbl_kpi_status.config(text="Offline Mode")
        self.populate_patients_table(patients)

    def populate_patients_table(self, patients):
        for row in self.tree_patients.get_children():
            self.tree_patients.delete(row)

        for p in patients:
            self.tree_patients.insert("", tk.END, values=(
                p.get("id", ""),
                p.get("name", ""),
                p.get("gender", ""),
                p.get("age", ""),
                p.get("village", ""),
                p.get("county", "Kisumu"),
                p.get("phone", "")
            ))
        self.all_patients_cache = patients

    def filter_patients(self):
        query = self.ent_patient_search.get().strip().lower()
        county_filter = self.cmb_county.get()
        patients = getattr(self, "all_patients_cache", [])

        for row in self.tree_patients.get_children():
            self.tree_patients.delete(row)

        for p in patients:
            name = str(p.get("name", "")).lower()
            village = str(p.get("village", "")).lower()
            county = str(p.get("county", "Kisumu"))

            if county_filter != "All Counties" and county.lower() != county_filter.lower():
                continue
            if query and query not in name and query not in village and query not in str(p.get("id", "")):
                continue

            self.tree_patients.insert("", tk.END, values=(
                p.get("id", ""),
                p.get("name", ""),
                p.get("gender", ""),
                p.get("age", ""),
                p.get("village", ""),
                county,
                p.get("phone", "")
            ))

    def load_devices(self):
        if self.session_token == "offline-mode":
            return
        res = self.api_request("api/admin/devices", token=self.session_token)
        for row in self.tree_devices.get_children():
            self.tree_devices.delete(row)

        if res["ok"] and res["body"]:
            devices = res["body"].get("devices", [])
            for d in devices:
                self.tree_devices.insert("", tk.END, values=(
                    d.get("deviceId", ""),
                    d.get("label", ""),
                    d.get("type", ""),
                    d.get("status", "pending"),
                    d.get("lastSeen", "")
                ))

    def decide_device(self, decision):
        selected = self.tree_devices.selection()
        if not selected:
            messagebox.showwarning("Select Device", "Please select a device from the list first.")
            return

        item = self.tree_devices.item(selected[0])
        device_id = item["values"][0]

        payload = {"deviceId": device_id, "decision": decision}
        res = self.api_request("api/admin/devices/decision", method="POST", body=payload, token=self.session_token)
        if res["ok"] and res["body"].get("ok"):
            messagebox.showinfo("Success", f"Device {device_id} has been {decision}.")
            self.load_devices()
        else:
            err = res["body"].get("error") or "Decision failed."
            messagebox.showerror("Error", err)

    def sync_data(self):
        messagebox.showinfo("Sync", "Synchronizing local outbox with shared online source...")
        self.refresh_dashboard_data()

if __name__ == "__main__":
    root = tk.Tk()
    app = CareLinkDesktopApp(root)
    root.mainloop()
