const menuModel = require("../models/menuModel");

async function getMenu(req, res) {
    try {
        const result = await menuModel.getAllMenuItems();

        res.status(200).json({
            success: true,
            count: result.menu.length,
            data: result.menu,
            addons: result.addons,
            sugarOptions: result.sugarOptions
        });

    } catch (error) {
        console.error("Get menu failed:", error.code || "database error");

        res.status(500).json({
            success: false,
            message: "Unable to retrieve the menu."
        });
    }
}

module.exports = {
    getMenu
};
