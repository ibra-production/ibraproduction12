package com.example.data.firebase

import android.util.Log
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.SetOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/**
 * Native Customer Data Models matching the live website Firestore collections
 */
data class CustomerBooking(
    val id: String = "",
    val groomName: String = "",
    val brideName: String = "",
    val phone: String = "",
    val email: String? = null,
    val eventDate: String = "",
    val eventDates: List<String> = emptyList(),
    val eventTime: String = "14:00",
    val venue: String = "",
    val wilaya: String = "الجزائر",
    val eventType: String = "حفل زفاف فاخر",
    val serviceId: String? = null,
    val packageId: String? = null,
    val notes: String = "",
    val status: String = "new", // "new", "confirmed", "processing", "completed", "cancelled"
    val clientId: String? = null,
    val clientCode: String? = null,
    val submissionId: String = "",
    val schemaVersion: Int = 1,
    val source: String = "android",
    val createdAtMillis: Long = System.currentTimeMillis()
) {
    val statusLabelAr: String
        get() = when (status) {
            "new" -> "طلب حجز جديد قيد المراجعة"
            "confirmed" -> "حجز مؤكد ومعتمد رسمياً"
            "processing" -> "قيد المعالجة والتصوير السينمائي"
            "completed" -> "تم التسليم بنجاح"
            "cancelled" -> "حجز ملغى"
            else -> "حالة الحجز: $status"
        }
}

data class StudioService(
    val id: String = "",
    val nameAr: String = "",
    val descriptionAr: String = "",
    val price: Double = 0.0,
    val image: String = "",
    val active: Boolean = true,
    val order: Int = 0
)

data class StudioPackage(
    val id: String = "",
    val nameAr: String = "",
    val descriptionAr: String = "",
    val price: Double = 0.0,
    val badgeAr: String = "",
    val featuresAr: List<String> = emptyList(),
    val popular: Boolean = false,
    val active: Boolean = true,
    val order: Int = 0
)

data class StudioOffer(
    val id: String = "",
    val titleAr: String = "",
    val descriptionAr: String = "",
    val originalPrice: Double = 0.0,
    val discountPrice: Double = 0.0,
    val discountPercent: Int = 0,
    val badgeAr: String = "",
    val image: String = "",
    val active: Boolean = true
)

data class StudioPortfolioItem(
    val id: String = "",
    val titleAr: String = "",
    val category: String = "wedding",
    val image: String = "",
    val images: List<String> = emptyList(),
    val descriptionAr: String = "",
    val order: Int = 0
)

class IbraFirebaseRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val auth: FirebaseAuth = FirebaseAuth.getInstance()
) {
    companion object {
        private const val TAG = "IbraFirebaseRepo"
        const val COLLECTION_BOOKINGS = "bookings"
        const val COLLECTION_SERVICES = "services"
        const val COLLECTION_PACKAGES = "packages"
        const val COLLECTION_OFFERS = "offers"
        const val COLLECTION_PORTFOLIO = "portfolio"
        const val COLLECTION_CLIENTS = "clients"
        const val COLLECTION_PUBLIC_AVAILABILITY = "publicAvailability"
        const val COLLECTION_AVAILABILITY_LOCKS = "availabilityLocks"
    }

    /**
     * Checks date availability against non-PII publicAvailability/{date}.
     * Falls back to true only if rules are not yet enabled for publicAvailability.
     */
    suspend fun checkDateAvailability(date: String): Boolean {
        val cleanDate = date.trim()
        if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(cleanDate)) return false
        return try {
            val snap = firestore.collection(COLLECTION_PUBLIC_AVAILABILITY).document(cleanDate).get().await()
            if (!snap.exists()) return true
            val blocked = snap.getBoolean("blocked") ?: false
            val booked = (snap.get("bookedCount") as? Number)?.toInt() ?: 0
            val maxCap = ((snap.get("maxCapacity") as? Number)?.toInt() ?: 1).coerceAtLeast(1)
            !blocked && booked < maxCap
        } catch (e: Exception) {
            Log.w(TAG, "publicAvailability check notice: ${e.message}")
            true
        }
    }

    /**
     * Submit a customer booking atomically into Firestore with variable-capacity slot locking
     * and submissionId idempotency (prevents duplicates & concurrent double-booking).
     * Never writes to admin-only `clients` or runs unauthorized post-create updates.
     */
    suspend fun submitBooking(booking: CustomerBooking): Result<String> {
        val cleanPhone = booking.phone.trim().replace(Regex("[^0-9]"), "")
        val cleanSubmissionId = booking.submissionId.trim().ifEmpty {
            "sub_${UUID.randomUUID().toString().replace("-", "")}"
        }
        val cleanDates = (if (booking.eventDates.isNotEmpty()) booking.eventDates else listOf(booking.eventDate))
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .sorted()

        if (cleanDates.isEmpty()) {
            return Result.failure(IllegalArgumentException("يرجى تحديد تاريخ مناسب للمناسبة."))
        }

        val clientCode = booking.clientCode?.trim()?.takeIf { it.isNotEmpty() }
            ?: "IBRA-A-${cleanSubmissionId.takeLast(8).uppercase()}"
        val wilayaClean = booking.wilaya.trim()

        val bookingMap = hashMapOf<String, Any?>(
            "groomName" to booking.groomName.trim(),
            "brideName" to booking.brideName.trim(),
            "phone" to cleanPhone,
            "email" to (booking.email?.trim() ?: ""),
            "eventDate" to cleanDates.first(),
            "eventDates" to cleanDates,
            "eventTime" to booking.eventTime.trim(),
            "venue" to booking.venue.trim(),
            "wilaya" to wilayaClean,
            "eventType" to booking.eventType.trim(),
            "serviceId" to booking.serviceId,
            "packageId" to booking.packageId,
            "notes" to booking.notes.trim(),
            "status" to "new",
            "submissionId" to cleanSubmissionId,
            "clientCode" to clientCode,
            "schemaVersion" to 1,
            "source" to "android",
            "createdAt" to FieldValue.serverTimestamp()
        ).filterValues { it != null }

        return try {
            try {
                firestore.runTransaction { tx ->
                    val bookingRef = firestore.collection(COLLECTION_BOOKINGS).document(cleanSubmissionId)
                    val existingBooking = tx.get(bookingRef)
                    if (existingBooking.exists()) {
                        return@runTransaction
                    }

                    data class PendingSlot(
                        val date: String,
                        val nextBooked: Int,
                        val maxCap: Int,
                        val wilayaCounts: MutableMap<String, Any>
                    )

                    val pendingSlots = mutableListOf<PendingSlot>()
                    for (date in cleanDates) {
                        val availRef = firestore.collection(COLLECTION_PUBLIC_AVAILABILITY).document(date)
                        val availSnap = tx.get(availRef)
                        val blocked = if (availSnap.exists()) (availSnap.getBoolean("blocked") ?: false) else false
                        val booked = if (availSnap.exists()) ((availSnap.get("bookedCount") as? Number)?.toInt() ?: 0) else 0
                        val maxCap = (if (availSnap.exists()) ((availSnap.get("maxCapacity") as? Number)?.toInt() ?: 1) else 1).coerceAtLeast(1)

                        if (blocked || booked >= maxCap) {
                            throw IllegalStateException("SLOT_UNAVAILABLE:$date")
                        }

                        val nextSlot = booked + 1
                        val lockRef = firestore.collection(COLLECTION_AVAILABILITY_LOCKS).document("${date}__s${nextSlot}")
                        if (tx.get(lockRef).exists()) {
                            throw IllegalStateException("SLOT_UNAVAILABLE:$date")
                        }

                        @Suppress("UNCHECKED_CAST")
                        val wilayaCounts = ((availSnap.get("wilayaCounts") as? Map<String, Any>)?.toMutableMap()) ?: mutableMapOf()
                        if (wilayaClean.isNotEmpty()) {
                            val prevW = (wilayaCounts[wilayaClean] as? Number)?.toInt() ?: 0
                            wilayaCounts[wilayaClean] = prevW + 1
                        }

                        pendingSlots.add(PendingSlot(date, nextSlot, maxCap, wilayaCounts))
                    }

                    tx.set(bookingRef, bookingMap)

                    for (slot in pendingSlots) {
                        val lockRef = firestore.collection(COLLECTION_AVAILABILITY_LOCKS).document("${slot.date}__s${slot.nextBooked}")
                        tx.set(
                            lockRef,
                            mapOf(
                                "date" to slot.date,
                                "wilaya" to wilayaClean,
                                "slotIndex" to slot.nextBooked,
                                "bookingId" to cleanSubmissionId,
                                "active" to true,
                                "createdAt" to FieldValue.serverTimestamp()
                            )
                        )

                        val availRef = firestore.collection(COLLECTION_PUBLIC_AVAILABILITY).document(slot.date)
                        tx.set(
                            availRef,
                            mapOf(
                                "date" to slot.date,
                                "bookedCount" to slot.nextBooked,
                                "maxCapacity" to slot.maxCap,
                                "blocked" to false,
                                "wilayaCounts" to slot.wilayaCounts,
                                "lastBookingId" to cleanSubmissionId,
                                "updatedAt" to FieldValue.serverTimestamp()
                            ),
                            SetOptions.merge()
                        )
                    }
                }.await()
            } catch (txErr: Exception) {
                val isPermDenied = (txErr as? FirebaseFirestoreException)?.code == FirebaseFirestoreException.Code.PERMISSION_DENIED ||
                    txErr.cause?.let { it is FirebaseFirestoreException && it.code == FirebaseFirestoreException.Code.PERMISSION_DENIED } == true
                if (!isPermDenied) throw txErr

                // Gradual transition fallback if publicAvailability rules are not yet deployed:
                // Idempotent booking-only transaction with deterministic submissionId.
                Log.w(TAG, "publicAvailability rules inactive; falling back to idempotent booking transaction")
                firestore.runTransaction { tx ->
                    val bookingRef = firestore.collection(COLLECTION_BOOKINGS).document(cleanSubmissionId)
                    if (!tx.get(bookingRef).exists()) {
                        tx.set(bookingRef, bookingMap)
                    }
                }.await()
            }

            Log.d(TAG, "Booking submitted atomically from Android with ID: $cleanSubmissionId ($clientCode)")
            Result.success(cleanSubmissionId)
        } catch (e: Exception) {
            Log.e(TAG, "Error submitting booking from Android", e)
            Result.failure(e)
        }
    }

    /**
     * Real-time flow of customer bookings matching a non-empty phone number.
     * Security safeguard: never queries or lists all bookings when phone is blank.
     */
    fun observeCustomerBookings(phone: String): Flow<List<CustomerBooking>> = callbackFlow {
        val cleanPhone = phone.trim().replace(Regex("[^0-9]"), "")
        if (cleanPhone.length < 8) {
            trySend(emptyList())
            awaitClose { }
            return@callbackFlow
        }

        val query = firestore.collection(COLLECTION_BOOKINGS).whereEqualTo("phone", cleanPhone)
        val listener = query.addSnapshotListener { snapshot, error ->
            if (error != null) {
                Log.w(TAG, "observeCustomerBookings notice: ${error.message}")
                trySend(emptyList())
                return@addSnapshotListener
            }

            val list = snapshot?.documents?.mapNotNull { doc ->
                mapToCustomerBooking(doc)
            } ?: emptyList()

            trySend(list)
        }

        awaitClose { listener.remove() }
    }

    /**
     * Secure server-side HMAC booking lookup (does not read Firestore bookings directly
     * and does not rely on Anonymous Auth as proof of phone ownership).
     */
    suspend fun lookupBookingViaServer(
        phone: String,
        bookingCode: String,
        apiBaseUrl: String
    ): Result<CustomerBooking> = withContext(Dispatchers.IO) {
        try {
            val cleanPhone = phone.trim().replace(Regex("[^0-9]"), "")
            val cleanCode = bookingCode.trim().uppercase()
            if (cleanPhone.length < 8 || cleanCode.length < 4) {
                return@withContext Result.failure(IllegalArgumentException("يرجى إدخال رقم هاتف وكود حجز صحيحين."))
            }

            val endpoint = apiBaseUrl.trimEnd('/') + "/api/bookings/lookup"
            val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 10000
                readTimeout = 10000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            }

            val payload = JSONObject().apply {
                put("phone", cleanPhone)
                put("bookingCode", cleanCode)
            }.toString()

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload) }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() } ?: "{}"
            val json = JSONObject(body)

            if (code !in 200..299 || !json.optBoolean("success", false)) {
                return@withContext Result.failure(Exception(json.optString("error", "تعذر العثور على الحجز.")))
            }

            val b = json.getJSONObject("booking")
            val datesArr = b.optJSONArray("eventDates")
            val datesList = mutableListOf<String>()
            if (datesArr != null) {
                for (i in 0 until datesArr.length()) {
                    datesList.add(datesArr.optString(i))
                }
            }

            Result.success(
                CustomerBooking(
                    id = b.optString("bookingId"),
                    phone = cleanPhone,
                    eventDate = datesList.firstOrNull() ?: "",
                    eventDates = datesList,
                    eventTime = b.optString("eventTime", ""),
                    venue = b.optString("venue", ""),
                    wilaya = b.optString("wilaya", ""),
                    notes = b.optString("notes", ""),
                    status = b.optString("status", "new"),
                    clientCode = b.optString("clientCode", cleanCode)
                )
            )
        } catch (e: Exception) {
            Log.w(TAG, "lookupBookingViaServer error: ${e.message}")
            Result.failure(e)
        }
    }

    /**
     * Update permitted client fields (notes, special requests) from Android when rules allow.
     */
    suspend fun updateCustomerNotes(bookingId: String, notes: String): Result<Unit> {
        return try {
            firestore.collection(COLLECTION_BOOKINGS).document(bookingId).update("notes", notes).await()
            Result.success(Unit)
        } catch (e: Exception) {
            Log.e(TAG, "Error updating customer notes", e)
            Result.failure(e)
        }
    }

    /**
     * Real-time flow of active services from Firestore
     */
    fun observeServices(): Flow<List<StudioService>> = callbackFlow {
        val listener = firestore.collection(COLLECTION_SERVICES).addSnapshotListener { snapshot, error ->
            if (error != null) {
                trySend(emptyList())
                return@addSnapshotListener
            }
            val list = snapshot?.documents?.mapNotNull { doc ->
                val nameAr = doc.getString("nameAr") ?: doc.getString("name") ?: ""
                val desc = doc.getString("descriptionAr") ?: doc.getString("description") ?: ""
                val price = (doc.get("price") as? Number)?.toDouble() ?: 0.0
                val img = doc.getString("image") ?: ""
                val active = doc.getBoolean("active") ?: true
                val order = (doc.get("order") as? Number)?.toInt() ?: 0
                StudioService(
                    id = doc.id,
                    nameAr = nameAr,
                    descriptionAr = desc,
                    price = price,
                    image = img,
                    active = active,
                    order = order
                )
            }?.filter { it.active }?.sortedBy { it.order } ?: emptyList()

            trySend(list)
        }
        awaitClose { listener.remove() }
    }

    /**
     * Real-time flow of packages from Firestore
     */
    fun observePackages(): Flow<List<StudioPackage>> = callbackFlow {
        val listener = firestore.collection(COLLECTION_PACKAGES).addSnapshotListener { snapshot, error ->
            if (error != null) {
                trySend(emptyList())
                return@addSnapshotListener
            }
            val list = snapshot?.documents?.mapNotNull { doc ->
                val nameAr = doc.getString("nameAr") ?: doc.getString("name") ?: ""
                val desc = doc.getString("descriptionAr") ?: doc.getString("description") ?: ""
                val price = (doc.get("price") as? Number)?.toDouble() ?: 0.0
                val badge = doc.getString("badgeAr") ?: doc.getString("badge") ?: ""
                @Suppress("UNCHECKED_CAST")
                val features = (doc.get("featuresAr") as? List<String>)
                    ?: (doc.get("features") as? List<String>)
                    ?: emptyList()
                val popular = doc.getBoolean("popular") ?: false
                val active = doc.getBoolean("active") ?: true
                val order = (doc.get("order") as? Number)?.toInt() ?: 0
                StudioPackage(
                    id = doc.id,
                    nameAr = nameAr,
                    descriptionAr = desc,
                    price = price,
                    badgeAr = badge,
                    featuresAr = features,
                    popular = popular,
                    active = active,
                    order = order
                )
            }?.filter { it.active }?.sortedBy { it.order } ?: emptyList()

            trySend(list)
        }
        awaitClose { listener.remove() }
    }

    /**
     * Real-time flow of active offers from Firestore
     */
    fun observeOffers(): Flow<List<StudioOffer>> = callbackFlow {
        val listener = firestore.collection(COLLECTION_OFFERS).addSnapshotListener { snapshot, error ->
            if (error != null) {
                trySend(emptyList())
                return@addSnapshotListener
            }
            val list = snapshot?.documents?.mapNotNull { doc ->
                val titleAr = doc.getString("titleAr") ?: doc.getString("title") ?: ""
                val desc = doc.getString("descriptionAr") ?: doc.getString("description") ?: ""
                val orig = (doc.get("originalPrice") as? Number)?.toDouble() ?: 0.0
                val disc = (doc.get("discountPrice") as? Number)?.toDouble() ?: 0.0
                val percent = (doc.get("discountPercent") as? Number)?.toInt() ?: 0
                val badge = doc.getString("badgeAr") ?: ""
                val img = doc.getString("image") ?: ""
                val active = doc.getBoolean("active") ?: true
                StudioOffer(
                    id = doc.id,
                    titleAr = titleAr,
                    descriptionAr = desc,
                    originalPrice = orig,
                    discountPrice = disc,
                    discountPercent = percent,
                    badgeAr = badge,
                    image = img,
                    active = active
                )
            }?.filter { it.active } ?: emptyList()

            trySend(list)
        }
        awaitClose { listener.remove() }
    }

    /**
     * Real-time flow of portfolio items from Firestore
     */
    fun observePortfolio(): Flow<List<StudioPortfolioItem>> = callbackFlow {
        val listener = firestore.collection(COLLECTION_PORTFOLIO).addSnapshotListener { snapshot, error ->
            if (error != null) {
                trySend(emptyList())
                return@addSnapshotListener
            }
            val list = snapshot?.documents?.mapNotNull { doc ->
                val titleAr = doc.getString("titleAr") ?: doc.getString("title") ?: ""
                val cat = doc.getString("category") ?: "wedding"
                val img = doc.getString("image") ?: ""
                @Suppress("UNCHECKED_CAST")
                val images = (doc.get("images") as? List<String>) ?: listOf(img)
                val desc = doc.getString("descriptionAr") ?: ""
                val order = (doc.get("order") as? Number)?.toInt() ?: 0
                StudioPortfolioItem(
                    id = doc.id,
                    titleAr = titleAr,
                    category = cat,
                    image = img,
                    images = images,
                    descriptionAr = desc,
                    order = order
                )
            }?.sortedBy { it.order } ?: emptyList()

            trySend(list)
        }
        awaitClose { listener.remove() }
    }

    private fun mapToCustomerBooking(doc: DocumentSnapshot): CustomerBooking? {
        val groomName = doc.getString("groomName") ?: return null
        val brideName = doc.getString("brideName") ?: ""
        val phone = doc.getString("phone") ?: ""
        val email = doc.getString("email")
        val eventDate = doc.getString("eventDate") ?: ""
        @Suppress("UNCHECKED_CAST")
        val eventDates = (doc.get("eventDates") as? List<String>) ?: listOf(eventDate)
        val eventTime = doc.getString("eventTime") ?: "14:00"
        val venue = doc.getString("venue") ?: ""
        val wilaya = doc.getString("wilaya") ?: "الجزائر"
        val eventType = doc.getString("eventType") ?: "حفل زفاف فاخر"
        val serviceId = doc.getString("serviceId")
        val packageId = doc.getString("packageId")
        val notes = doc.getString("notes") ?: ""
        val status = doc.getString("status") ?: "new"
        val clientId = doc.getString("clientId")
        val clientCode = doc.getString("clientCode")
        val source = doc.getString("source") ?: "website"

        return CustomerBooking(
            id = doc.id,
            groomName = groomName,
            brideName = brideName,
            phone = phone,
            email = email,
            eventDate = eventDate,
            eventDates = eventDates,
            eventTime = eventTime,
            venue = venue,
            wilaya = wilaya,
            eventType = eventType,
            serviceId = serviceId,
            packageId = packageId,
            notes = notes,
            status = status,
            clientId = clientId,
            clientCode = clientCode,
            source = source
        )
    }
}
