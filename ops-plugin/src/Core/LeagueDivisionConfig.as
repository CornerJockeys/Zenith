class OpsDivisionInfo {
    string key;
    string name;
    string shortName;
    array<string> aliases;
}

class OpsLeaderboardView {
    string id;
    array<string> members;
}

namespace LeagueDivisionConfig {
    bool Loaded = false;
    string LeagueId = "";
    dictionary Divisions;
    dictionary Views;
    array<string> DivisionOrder;
    array<string> ViewOrder;

    void Clear() {
        Loaded = false;
        LeagueId = "";
        Divisions.DeleteAll();
        Views.DeleteAll();
        DivisionOrder.RemoveRange(0, DivisionOrder.Length);
        ViewOrder.RemoveRange(0, ViewOrder.Length);
    }

    bool ContainsString(const array<string>@ values, const string &in candidate) {
        if (values is null) return false;
        string normalized = candidate.ToUpper();
        for (uint i = 0; i < values.Length; i++) {
            if (values[i].ToUpper() == normalized) return true;
        }
        return false;
    }

    bool LoadDivisions(Json::Value@ divisionsRoot) {
        if (divisionsRoot is null || divisionsRoot.GetType() != Json::Type::Object) return false;
        if (!divisionsRoot.HasKey("divisions")) return false;

        auto divisionsJson = divisionsRoot["divisions"];
        if (divisionsJson.GetType() != Json::Type::Object) return false;

        auto keys = divisionsJson.GetKeys();
        for (uint i = 0; i < keys.Length; i++) {
            string key = keys[i].ToUpper();
            auto value = divisionsJson[keys[i]];
            if (value.GetType() != Json::Type::Object) continue;

            auto division = OpsDivisionInfo();
            division.key = key;
            division.name = value.HasKey("name") ? string(value["name"]) : key;
            division.shortName = value.HasKey("shortName") ? string(value["shortName"]) : division.name;
            division.aliases.InsertLast(key);
            division.aliases.InsertLast(division.name.ToUpper());
            division.aliases.InsertLast(division.shortName.ToUpper());

            if (value.HasKey("aliases") && value["aliases"].GetType() == Json::Type::Array) {
                auto aliases = value["aliases"];
                for (uint a = 0; a < aliases.Length; a++) {
                    string alias = string(aliases[a]).ToUpper();
                    if (alias.Length > 0 && !ContainsString(division.aliases, alias)) {
                        division.aliases.InsertLast(alias);
                    }
                }
            }

            @Divisions[key] = division;
        }

        if (divisionsRoot.HasKey("order") && divisionsRoot["order"].GetType() == Json::Type::Array) {
            auto order = divisionsRoot["order"];
            for (uint i = 0; i < order.Length; i++) {
                string key = string(order[i]).ToUpper();
                if (Divisions.Exists(key)) DivisionOrder.InsertLast(key);
            }
        }

        if (DivisionOrder.Length == 0) {
            auto loadedKeys = Divisions.GetKeys();
            for (uint i = 0; i < loadedKeys.Length; i++) {
                DivisionOrder.InsertLast(loadedKeys[i]);
            }
        }

        return DivisionOrder.Length > 0;
    }

    bool LoadViews(Json::Value@ leaderboardRoot) {
        if (leaderboardRoot is null || leaderboardRoot.GetType() != Json::Type::Object) return false;
        if (!leaderboardRoot.HasKey("viewOrder") || leaderboardRoot["viewOrder"].GetType() != Json::Type::Array) {
            return false;
        }

        Json::Value@ combinedViews = null;
        if (leaderboardRoot.HasKey("combinedViews")
            && leaderboardRoot["combinedViews"].GetType() == Json::Type::Object) {
            @combinedViews = leaderboardRoot["combinedViews"];
        }

        auto order = leaderboardRoot["viewOrder"];
        for (uint i = 0; i < order.Length; i++) {
            string viewId = string(order[i]).ToUpper();
            auto view = OpsLeaderboardView();
            view.id = viewId;

            if (Divisions.Exists(viewId)) {
                view.members.InsertLast(viewId);
            } else if (combinedViews !is null
                && combinedViews.HasKey(viewId)
                && combinedViews[viewId].GetType() == Json::Type::Array) {
                auto members = combinedViews[viewId];
                for (uint m = 0; m < members.Length; m++) {
                    string member = string(members[m]).ToUpper();
                    if (Divisions.Exists(member) && !ContainsString(view.members, member)) {
                        view.members.InsertLast(member);
                    }
                }
            }

            if (view.members.Length == 0) {
                warn("TM League: skipping leaderboard view with no configured divisions: " + viewId);
                continue;
            }

            @Views[viewId] = view;
            ViewOrder.InsertLast(viewId);
        }

        return ViewOrder.Length > 0;
    }

    bool Initialize() {
        Clear();

        try {
            IO::FileSource file("data/league-config.generated.json");
            auto root = Json::Parse(file.ReadToEnd());
            if (root.GetType() != Json::Type::Object) {
                error("TM League: league-config.generated.json root is not an object.");
                return false;
            }

            if (!root.HasKey("leagueId") || !root.HasKey("divisions") || !root.HasKey("leaderboards")) {
                error("TM League: generated league config is missing leagueId, divisions, or leaderboards.");
                return false;
            }

            LeagueId = string(root["leagueId"]);
            if (!LoadDivisions(root["divisions"])) {
                error("TM League: generated league config contains no usable divisions.");
                return false;
            }

            if (!LoadViews(root["leaderboards"])) {
                error("TM League: generated league config contains no usable leaderboard views.");
                return false;
            }

            Loaded = true;
            trace(
                "TM League division config loaded: "
                + Text::Format("%d", DivisionOrder.Length)
                + " division(s), "
                + Text::Format("%d", ViewOrder.Length)
                + " leaderboard view(s)"
            );
            return true;
        } catch {
            error("TM League: failed to load generated league config: " + getExceptionInfo());
            return false;
        }
    }

    OpsDivisionInfo@ GetDivision(const string &in value) {
        string normalized = value.ToUpper();
        for (uint i = 0; i < DivisionOrder.Length; i++) {
            OpsDivisionInfo@ division = null;
            if (!Divisions.Get(DivisionOrder[i], @division) || division is null) continue;
            if (ContainsString(division.aliases, normalized)) return division;
        }
        return null;
    }

    string CanonicalDivision(const string &in value) {
        auto division = GetDivision(value);
        return division is null ? "" : division.key;
    }

    OpsLeaderboardView@ GetView(const string &in viewId) {
        OpsLeaderboardView@ view = null;
        string normalized = viewId.ToUpper();
        if (!Views.Get(normalized, @view)) return null;
        return view;
    }

    bool IsSupportedView(const string &in viewId) {
        return GetView(viewId) !is null;
    }

    string DefaultViewForDivision(const string &in divisionValue) {
        string canonical = CanonicalDivision(divisionValue);
        if (canonical.Length == 0 || !IsSupportedView(canonical)) return "";
        return canonical;
    }

    string CycleView(const string &in current, int direction) {
        if (ViewOrder.Length == 0) return "";
        string normalized = current.ToUpper();
        int currentIndex = -1;
        for (uint i = 0; i < ViewOrder.Length; i++) {
            if (ViewOrder[i] == normalized) {
                currentIndex = int(i);
                break;
            }
        }

        if (currentIndex < 0) return ViewOrder[0];

        int nextIndex = currentIndex + (direction >= 0 ? 1 : -1);
        if (nextIndex >= int(ViewOrder.Length)) nextIndex = 0;
        if (nextIndex < 0) nextIndex = int(ViewOrder.Length) - 1;
        return ViewOrder[uint(nextIndex)];
    }

    bool ViewContainsDivision(const string &in viewId, const string &in divisionValue) {
        auto view = GetView(viewId);
        if (view is null) return false;
        string canonical = CanonicalDivision(divisionValue);
        if (canonical.Length == 0) return false;
        return ContainsString(view.members, canonical);
    }
}
