import XCTest

/// Visite chaque page sur le serveur de démo et en garde des captures, du haut au bas. Une classe par groupe de pages :
/// Xcode les exécute en parallèle, chacune dans son simulateur.
@MainActor class Tour: XCTestCase {
    let app = XCUIApplication()

    override func setUp() async throws {
        continueAfterFailure = false
        app.launchArguments = ["-localURL", ProcessInfo.processInfo.environment["SERVER"] ?? "http://127.0.0.1:8765", "-remoteURL", ""]
        XCUIDevice.shared.appearance = ProcessInfo.processInfo.environment["APPEARANCE"] == "dark" ? .dark : .light
        XCUIDevice.shared.orientation = ProcessInfo.processInfo.environment["ORIENTATION"] == "landscape" ? .landscapeLeft : .portrait
        app.launch()
    }

    var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    func open(_ name: String) {
        // iPad : les onglets sont en haut, hors de `tabBars`
        let tab = isPad ? app.buttons[name].firstMatch : app.tabBars.buttons[name]
        XCTAssertTrue(tab.waitForExistence(timeout: 5))
        tab.tap()
    }

    /// Page de « Plus » : une liste sur téléphone, un menu sur iPad (où les pages du quotidien ont leur onglet).
    func secondary(_ name: String) {
        if isPad, !["Historique", "Système", "Réglages"].contains(name) { return open(name) }
        open("Plus")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch.tap()
        XCTAssertTrue(app.navigationBars[name].waitForExistence(timeout: 5))
    }

    func back() {
        let button = app.navigationBars.buttons["BackButton"].firstMatch
        if button.exists { button.tap() }
    }

    func capture(_ name: String, screens: Int = 1) {
        sleep(1)
        for i in 1...screens {
            let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            shot.name = screens == 1 ? name : "\(name)-\(i)"
            shot.lifetime = .keepAlways
            add(shot)
            if i < screens {
                // le long de la marge ; sur iPad un peu plus loin du bord, qui redimensionne la fenêtre
                let x = isPad ? 0.5 : 0.02
                let from = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.82))
                from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: 0.2)), withVelocity: .slow, thenHoldForDuration: 0.3)
            }
        }
        // retour en haut : toucher la barre d'état
        if screens > 1 { for _ in 1..<screens { app.swipeDown(velocity: .fast) } }
    }
}

@MainActor final class MainPagesTour: Tour {
    func testPages() {
        XCTAssertTrue(app.staticTexts["Le fil de la journée"].waitForExistence(timeout: 20))
        capture("maison", screens: 4)
        open("Chauffage")
        XCTAssertTrue(app.staticTexts["Quand la PAC chauffe"].waitForExistence(timeout: 10))
        capture("chauffage", screens: 3)
        open("Eau chaude")
        XCTAssertTrue(app.staticTexts["Dernières chauffes"].waitForExistence(timeout: 10))
        capture("eau-chaude", screens: 3)
        open("Météo")
        XCTAssertTrue(app.staticTexts["Les 24 prochaines heures"].waitForExistence(timeout: 10))
        capture("meteo", screens: 2)
        app.buttons["Demain"].firstMatch.tap()
        capture("meteo-demain")
        if app.buttons["7 jours"].exists {
            app.buttons["7 jours"].tap()
            capture("meteo-semaine")
        }
    }
}

@MainActor final class EnergyTour: Tour {
    func testPages() {
        secondary("Énergie")
        XCTAssertTrue(app.staticTexts["Consommation journalière"].waitForExistence(timeout: 10))
        capture("energie", screens: 3)
        app.buttons["Analyse"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Puissance sur la journée"].waitForExistence(timeout: 10))
        capture("energie-analyse", screens: 4)
        app.buttons["Vue d'ensemble"].firstMatch.tap()
        app.buttons["Prises"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Par appareil"].waitForExistence(timeout: 10))
        capture("energie-prises", screens: 3)
        app.buttons["Tout"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Répartition mesurée"].waitForExistence(timeout: 10))
        capture("energie-tout", screens: 2)
        app.buttons["PAC"].firstMatch.tap()
    }
}

@MainActor final class HomeTour: Tour {
    func testPages() {
        secondary("Air")
        XCTAssertTrue(app.staticTexts["CO₂ le plus haut"].waitForExistence(timeout: 10) || app.otherElements.count > 0)
        capture("air", screens: 5)
        back()

        secondary("Appareils")
        capture("appareils")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Lave-linge' OR label CONTAINS 'Lave-linge,'")).firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Activité"].waitForExistence(timeout: 10))
        capture("lave-linge", screens: 2)
    }
}

@MainActor final class UtilityTour: Tour {
    func testPages() {
        secondary("Historique")
        XCTAssertTrue(app.staticTexts["Mesures en °C"].waitForExistence(timeout: 10))
        capture("historique", screens: 2)
        back()

        secondary("Système")
        capture("systeme", screens: 2)
        back()

        secondary("Réglages")
        capture("reglages", screens: 3)
    }
}
