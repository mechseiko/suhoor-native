import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  View,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  SafeAreaView,
  Switch,
  TextInput,
  Modal,
  FlatList,
  Image,
  Platform,
  NativeModules,
} from 'react-native';
import {
  doc,
  updateDoc,
  serverTimestamp,
  getDoc,
  collection,
  documentId,
  query,
  where,
  getDocs,
  deleteDoc,
} from 'firebase/firestore';
import { db } from '../../config/firebase';
import { COLLECTIONS } from '../../config/firestoreSchema';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useLanguage } from '../../context/LanguageContext';
import { Text } from '../../components/ui';
import Ionicons from 'react-native-vector-icons/Ionicons';
import Toast from '../../components/Toast';
import { copyToClipboard } from '../../utils/clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { uploadGroupPicture, deleteProfilePicture } from '../../services/cloudinary';

export // Settings are read again on every visit, which made re-entry show skeletons for
// data that had not changed. This keeps the last painted state per group so the
// screen can render immediately and refresh behind it.
const settingsCache = new Map();
/** Member profiles, shared across settings visits in one session. */
const groupProfilesCache = new Map();

const GroupSettingsScreen = ({ route, navigation }) => {
  const {
    groupId,
    groupName,
    groupKey,
    isAdmin: initialIsAdmin,
    admins = [],
    allMembers: initialAllMembers = [],
  } = route.params || {};
  const { currentUser } = useAuth();
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();

  const [group, setGroup] = useState(null);
  const [isAdmin, setIsAdmin] = useState(initialIsAdmin || false);
  // False until the member list has been read and the role is actually known.
  const [permissionsReady, setPermissionsReady] = useState(false);
  const [allMembers, setAllMembers] = useState(
    Array.isArray(initialAllMembers) ? initialAllMembers : []
  );
  const [loading, setLoading] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [isUpdatingSetting, setIsUpdatingSetting] = useState(false);

  // Group permissions state (WhatsApp style)
  const [onlyAdminsEdit, setOnlyAdminsEdit] = useState(true);
  const [onlyAdminsInvite, setOnlyAdminsInvite] = useState(false);
  const [onlyAdminsBuzz, setOnlyAdminsBuzz] = useState(false);

  // Per-user group notification preference
  const [muteNotifications, setMuteNotifications] = useState(false);

  // Edit group name state
  const [isEditingName, setIsEditingName] = useState(false);
  const [editedName, setEditedName] = useState(groupName || '');
  const [savingName, setSavingName] = useState(false);

  // Add Admin Modal state
  const [showAddAdminModal, setShowAddAdminModal] = useState(false);
  const [adminSearch, setAdminSearch] = useState('');
  const [updatingAdminId, setUpdatingAdminId] = useState(null);

  // Group picture upload state
  const [isUploadingGroupPicture, setIsUploadingGroupPicture] = useState(false);

  // Toast state
  const [toastVisible, setToastVisible] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [toastType, setToastType] = useState('info');

  const triggerToast = (msg, type = 'info') => {
    setToastMsg(msg);
    setToastType(type);
    setToastVisible(true);
  };

  // Derive admin and non-admin lists
  const adminList = allMembers.filter((m) => m?.role === 'admin');
  const regularMembers = allMembers.filter((m) => m?.role !== 'admin');

  // Load mute setting from AsyncStorage
  useEffect(() => {
    if (!groupId) return;
    AsyncStorage.getItem(`@suhoor_group_mute_${groupId}`)
      .then((val) => {
        if (val === 'true') setMuteNotifications(true);
      })
      .catch((_) => { });
  }, [groupId]);

  const handleToggleMute = async (val) => {
    setMuteNotifications(val);
    try {
      await AsyncStorage.setItem(`@suhoor_group_mute_${groupId}`, val ? 'true' : 'false');
      // Native side owns the real enforcement: the FCM buzz path never runs JS.
      try {
        if (NativeModules?.AlarmBridge?.setMutedGroup) {
          NativeModules.AlarmBridge.setMutedGroup(groupId, Boolean(val)).catch(() => {});
        }
      } catch (_) {}
      triggerToast(
        val ? t('groups.notificationsMuted', 'Notifications muted for this group') : t('groups.notificationsUnmuted', 'Notifications unmuted for this group'),
        'info'
      );
    } catch (_) { }
  };

  // Group picture handling
  const pickImage = async () => {
    if (Platform.OS === 'web') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      return new Promise((resolve) => {
        input.onchange = (e) => {
          const file = e.target.files[0];
          if (file) resolve(file);
          else resolve(null);
        };
        input.click();
      });
    } else {
      try {
        const { pick: pickDocument, types: documentTypes } = require("@react-native-documents/picker");
        const [res] = await pickDocument({ type: [documentTypes.images] });
        return {
          uri: res.fileCopyUri || res.uri,
          type: res.type || "image/jpeg",
          name: res.name || "group.jpg",
        };
      } catch (err) {
        if (err?.code !== "DOCUMENT_PICKER_CANCELED") {
          console.error("Image pick error:", err);
        }
        return null;
      }
    }
  };

  const handleUploadGroupPicture = async () => {
    if (!groupId || !isAdmin) return;
    try {
      const file = await pickImage();
      if (!file) return;

      setIsUploadingGroupPicture(true);
      const { url, publicId } = await uploadGroupPicture(file, groupId);

      await updateDoc(doc(db, COLLECTIONS.groups, groupId), {
        group_picture_url: url,
        group_picture_public_id: publicId,
        updated_at: serverTimestamp(),
      });

      setGroup((prev) => ({ ...prev, group_picture_url: url, group_picture_public_id: publicId }));
      triggerToast(t('groups.groupPictureUpdated', 'Group picture updated successfully!'), 'success');
    } catch (error) {
      console.error("Group picture upload failed:", error);
      triggerToast(error.message || t('groups.uploadFailed', 'Failed to upload group picture'), 'error');
    } finally {
      setIsUploadingGroupPicture(false);
    }
  };

  const handleRemoveGroupPicture = async () => {
    if (!groupId || !isAdmin) return;
    Alert.alert(
      t('groups.removeGroupPictureTitle', 'Remove Group Picture'),
      t('groups.removeGroupPictureConfirm', 'Are you sure you want to remove the group picture?'),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('common.remove', 'Remove'),
          style: 'destructive',
          onPress: async () => {
            try {
              setIsUploadingGroupPicture(true);
              const publicId = group?.group_picture_public_id;
              if (publicId) {
                await deleteProfilePicture(publicId);
              }

              await updateDoc(doc(db, COLLECTIONS.groups, groupId), {
                group_picture_url: null,
                group_picture_public_id: null,
                updated_at: serverTimestamp(),
              });

              setGroup((prev) => ({ ...prev, group_picture_url: null, group_picture_public_id: null }));
              triggerToast(t('groups.groupPictureRemoved', 'Group picture removed'), 'success');
            } catch (error) {
              console.error("Group picture removal failed:", error);
              triggerToast(error.message || t('groups.removeFailed', 'Failed to remove group picture'), 'error');
            } finally {
              setIsUploadingGroupPicture(false);
            }
          },
        },
      ]
    );
  };

  const fetchGroupDetailsAndMembers = async () => {
    if (!groupId) return;
    const cached = settingsCache.get(groupId);
    if (cached) {
      // Instant paint, then refresh quietly.
      if (cached.group) {
        setGroup(cached.group);
        setEditedName(cached.group.name || groupName);
        setOnlyAdminsEdit(cached.group.only_admins_edit ?? true);
        setOnlyAdminsInvite(cached.group.only_admins_invite ?? false);
        setOnlyAdminsBuzz(cached.group.only_admins_buzz ?? false);
      }
      setAllMembers(cached.members);
      setIsAdmin(cached.isAdmin);
      setPermissionsReady(true);
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      // 1. Fetch Group document
      const groupRef = doc(db, COLLECTIONS.groups, groupId);
      const groupSnap = await getDoc(groupRef);
      let data = null;
      if (groupSnap.exists()) {
        data = { id: groupSnap.id, ...groupSnap.data() };
        setGroup(data);
        setEditedName(data.name || groupName);
        setOnlyAdminsEdit(data.only_admins_edit ?? true);
        setOnlyAdminsInvite(data.only_admins_invite ?? false);
        setOnlyAdminsBuzz(data.only_admins_buzz ?? false);
      }

      // 2. Fetch all members with profiles
      const membersRef = collection(db, COLLECTIONS.groupMembers);
      const q = query(membersRef, where('group_id', '==', groupId));
      const querySnapshot = await getDocs(q);

      const seen = new Map();
      const memberDocs = querySnapshot.docs;

      // One batched profile read for the list (ten ids per query) instead of a
      // sequential getDoc per member, which is what made this screen crawl.
      const ids = [...new Set(memberDocs.map((d) => d.data().user_id).filter(Boolean))];
      const missing = ids.filter((id) => !groupProfilesCache.has(id));
      for (let i = 0; i < missing.length; i += 10) {
        const chunk = missing.slice(i, i + 10);
        try {
          const snap = await getDocs(
            query(collection(db, COLLECTIONS.profiles), where(documentId(), 'in', chunk))
          );
          const found = new Set();
          snap.forEach((d) => {
            groupProfilesCache.set(d.id, { id: d.id, ...d.data() });
            found.add(d.id);
          });
          chunk.forEach((id) => {
            if (!found.has(id)) groupProfilesCache.set(id, null);
          });
        } catch (e) {
          await Promise.all(
            chunk.map(async (id) => {
              try {
                const snap = await getDoc(doc(db, COLLECTIONS.profiles, id));
                groupProfilesCache.set(id, snap.exists() ? { id, ...snap.data() } : null);
              } catch (inner) {
                groupProfilesCache.set(id, null);
              }
            })
          );
        }
      }

      for (const docSnap of memberDocs) {
        const memberData = docSnap.data();
        if (!memberData.user_id) continue;
        const existing = seen.get(memberData.user_id);
        if (existing && existing.role === 'admin') continue;

        const profile = groupProfilesCache.get(memberData.user_id);

        seen.set(memberData.user_id, {
          id: docSnap.id,
          ...memberData,
          profiles: profile || { id: memberData.user_id, display_name: 'Member' },
        });
      }

      const memberArray = [...seen.values()];
      setAllMembers(memberArray);

      // Determine if current user is admin
      let adminFlag = Boolean(cached?.isAdmin);
      if (currentUser) {
        if (data?.created_by === currentUser.uid) {
          adminFlag = true;
        } else {
          const currentMembership = memberArray.find(
            (m) => m.user_id === currentUser.uid || m.profiles?.id === currentUser.uid
          );
          if (currentMembership) {
            adminFlag = currentMembership.role === 'admin';
          }
        }
        setIsAdmin(adminFlag);
      }

      // Remember what was painted, so the next visit renders immediately.
      settingsCache.set(groupId, {
        group: data || cached?.group || null,
        members: memberArray,
        isAdmin: adminFlag,
      });
    } catch (err) {
      console.error('Error fetching group details & members:', err);
    } finally {
      setLoading(false);
      setPermissionsReady(true);
    }
  };

  useEffect(() => {
    fetchGroupDetailsAndMembers();
  }, [groupId, currentUser]);

  const handleUpdateSetting = async (field, value) => {
    if (!groupId || !isAdmin) return;
    setIsUpdatingSetting(true);
    try {
      const groupRef = doc(db, COLLECTIONS.groups, groupId);
      await updateDoc(groupRef, {
        [field]: value,
        updated_at: serverTimestamp(),
      });
      setGroup((prev) => ({ ...prev, [field]: value }));
      triggerToast(t('groups.settingsUpdated', 'Setting updated'), 'success');
    } catch (err) {
      console.error('Error updating setting:', err);
      triggerToast(t('groups.settingsUpdateError', 'Failed to update setting'), 'error');
    } finally {
      setIsUpdatingSetting(false);
    }
  };

  const handleSaveName = async () => {
    if (!editedName.trim() || !groupId) return;
    if (!isAdmin && onlyAdminsEdit) {
      triggerToast(t('groups.adminOnlyEdit', 'Only admins can edit the group name'), 'error');
      return;
    }
    setSavingName(true);
    try {
      const groupRef = doc(db, COLLECTIONS.groups, groupId);
      await updateDoc(groupRef, {
        name: editedName.trim(),
        updated_at: serverTimestamp(),
      });
      setGroup((prev) => ({ ...prev, name: editedName.trim() }));
      setIsEditingName(false);
      triggerToast(t('groups.nameUpdated', 'Group name updated!'), 'success');
    } catch (err) {
      console.error('Error saving group name:', err);
      triggerToast(t('groups.nameUpdateError', 'Failed to update name'), 'error');
    } finally {
      setSavingName(false);
    }
  };

  const handleRegenerateInviteLink = async () => {
    if (!group || !isAdmin) return;
    Alert.alert(
      t('groups.regenerateLinkTitle', 'Regenerate Invite Link'),
      t(
        'groups.regenerateLinkConfirm',
        'This will create a new invite link and group key. The old link will no longer work. Continue?'
      ),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('groups.regenerate', 'Regenerate'),
          style: 'destructive',
          onPress: async () => {
            setRegenerating(true);
            try {
              const newKey = Math.random().toString(36).substring(2, 10).toUpperCase();
              const groupRef = doc(db, COLLECTIONS.groups, groupId);
              await updateDoc(groupRef, {
                group_key: newKey,
                key_generated_at: serverTimestamp(),
              });
              setGroup((prev) => ({ ...prev, group_key: newKey }));
              triggerToast(t('groups.linkRegenerated', 'Invite link regenerated!'), 'success');
            } catch (err) {
              console.error('Error regenerating invite link:', err);
              triggerToast(t('groups.regenerateError', 'Failed to regenerate invite link.'), 'error');
            } finally {
              setRegenerating(false);
            }
          },
        },
      ]
    );
  };

  const handleCopyKey = async () => {
    if (!isAdmin && onlyAdminsInvite) {
      triggerToast(t('groups.onlyAdminsCanInvite', 'Only admins can share the invite key'), 'info');
      return;
    }
    const key = group?.group_key || groupKey;
    if (!key) return;
    await copyToClipboard(key);
    triggerToast(t('groups.groupKeyCopied', 'Group code copied!'), 'success');
  };

  const handleCopyInviteLink = async () => {
    if (!isAdmin && onlyAdminsInvite) {
      triggerToast(t('groups.onlyAdminsCanInvite', 'Only admins can share the invite link'), 'info');
      return;
    }
    const key = group?.group_key || groupKey;
    if (!key) return;
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://suhoor-group.web.app';
    const link = `${origin}/groups?groupKey=${key}`;
    const prefix = t('groups.shareInviteMessage', "Join my group on Suhoor, Let's wake up for suhoor together:");
    const shareText = `${prefix} ${link}`;
    await copyToClipboard(shareText);
    triggerToast(t('groups.inviteLinkCopied', 'Invite link copied!'), 'success');
  };

  // Promote a member to admin (WhatsApp style)
  const handlePromoteToAdmin = (member) => {
    if (!isAdmin || !member?.id) return;
    const memberName =
      member.profiles?.display_name || member.profiles?.email || 'this member';

    Alert.alert(
      t('groups.makeAdminTitle', 'Make Group Admin'),
      t('groups.makeAdminConfirm', { name: memberName }),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('groups.makeAdmin', 'Make Admin'),
          onPress: async () => {
            setUpdatingAdminId(member.id);
            try {
              const memberRef = doc(db, COLLECTIONS.groupMembers, member.id);
              await updateDoc(memberRef, {
                role: 'admin',
                updated_at: serverTimestamp(),
              });
              setAllMembers((prev) =>
                prev.map((m) => (m.id === member.id ? { ...m, role: 'admin' } : m))
              );
              setShowAddAdminModal(false);
              triggerToast(t('groups.adminAssigned', `${memberName} is now a group admin!`), 'success');
            } catch (err) {
              console.error('Error promoting member to admin:', err);
              triggerToast(t('groups.adminAssignError', 'Failed to assign admin permissions'), 'error');
            } finally {
              setUpdatingAdminId(null);
            }
          },
        },
      ]
    );
  };

  // Demote/dismiss a co-admin (WhatsApp style)
  const handleDismissAdmin = (adminMember) => {
    if (!isAdmin || !adminMember?.id) return;
    const isSelf =
      adminMember.user_id === currentUser?.uid ||
      adminMember.profiles?.id === currentUser?.uid;

    if (isSelf) {
      Alert.alert(
        t('groups.cannotDismissSelf', 'Cannot Dismiss Yourself'),
        t('groups.cannotDismissSelfMsg', 'You cannot dismiss yourself as admin. If you wish to leave, use Leave Group or transfer ownership.')
      );
      return;
    }

    if (adminList.length <= 1) {
      Alert.alert(
        t('groups.actionNotAllowed', 'Action Not Allowed'),
        t('groups.minAdminRequired', 'A group must have at least one admin. Add another admin first before removing this one.')
      );
      return;
    }

    const adminName =
      adminMember.profiles?.display_name || adminMember.profiles?.email || 'this admin';

    Alert.alert(
      t('groups.dismissAdminTitle', 'Dismiss as Admin'),
      t('groups.dismissAdminConfirm', { name: adminName }),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('groups.dismiss', 'Dismiss'),
          style: 'destructive',
          onPress: async () => {
            setUpdatingAdminId(adminMember.id);
            try {
              const memberRef = doc(db, COLLECTIONS.groupMembers, adminMember.id);
              await updateDoc(memberRef, {
                role: 'member',
                updated_at: serverTimestamp(),
              });
              setAllMembers((prev) =>
                prev.map((m) => (m.id === adminMember.id ? { ...m, role: 'member' } : m))
              );
              triggerToast(t('groups.adminDismissed', `${adminName} is no longer an admin`), 'info');
            } catch (err) {
              console.error('Error dismissing admin:', err);
              triggerToast(t('groups.adminDismissError', 'Failed to remove admin status'), 'error');
            } finally {
              setUpdatingAdminId(null);
            }
          },
        },
      ]
    );
  };

  const handleLeaveGroup = () => {
    if (!currentUser) return;
    if (isAdmin && adminList.length === 1) {
      Alert.alert(
        t('common.cannotLeave', 'Cannot Leave'),
        t(
          'groups.cannotLeaveAsAdmin',
          'You are the sole admin. Please appoint another member as admin first, or use Disband Group to permanently delete this group.'
        )
      );
      return;
    }
    Alert.alert(
      t('groups.leave', 'Leave Group'),
      t('groups.leaveGroupConfirm', 'Are you sure you want to leave this group?'),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('groups.leave', 'Leave'),
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              const membersRef = collection(db, COLLECTIONS.groupMembers);
              const q = query(
                membersRef,
                where('group_id', '==', groupId),
                where('user_id', '==', currentUser.uid)
              );
              const snap = await getDocs(q);
              if (!snap.empty) {
                await deleteDoc(doc(db, COLLECTIONS.groupMembers, snap.docs[0].id));
              }
              triggerToast(t('groups.leftGroup', 'You have left the group'), 'success');
              navigation.navigate('GroupsList');
            } catch (err) {
              console.error(err);
              triggerToast(t('groups.leaveGroupError', 'Failed to leave group'), 'error');
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  const handleDeleteGroup = () => {
    if (!currentUser || !isAdmin) return;
    Alert.alert(
      t('groups.deleteGroup', 'Disband & Delete Group'),
      t(
        'groups.deleteGroupConfirm',
        'Are you sure you want to permanently delete this group? All members will be removed and this action cannot be undone.'
      ),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('common.delete', 'Delete Group'),
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              const membersRef = collection(db, COLLECTIONS.groupMembers);
              const q = query(membersRef, where('group_id', '==', groupId));
              const snap = await getDocs(q);
              const deletes = snap.docs.map((d) => deleteDoc(d.ref));
              await Promise.all(deletes);

              await deleteDoc(doc(db, COLLECTIONS.groups, groupId));
              triggerToast(t('groups.groupDeleted', 'Group deleted successfully'), 'success');
              navigation.navigate('GroupsList');
            } catch (err) {
              console.error('Error deleting group:', err);
              triggerToast(t('groups.deleteGroupError', 'Failed to delete group'), 'error');
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  if (loading && !group) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      </SafeAreaView>
    );
  }

  // Filter candidates for adding as admin
  const candidateMembers = regularMembers.filter((m) => {
    if (!adminSearch.trim()) return true;
    const name = (m.profiles?.display_name || '').toLowerCase();
    const email = (m.profiles?.email || '').toLowerCase();
    return (
      name.includes(adminSearch.toLowerCase()) ||
      email.includes(adminSearch.toLowerCase())
    );
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <Toast
        message={toastMsg}
        type={toastType}
        visible={toastVisible}
        onDismiss={() => setToastVisible(false)}
      />

      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: colors.surface, borderBottomColor: colors.border },
        ]}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backButton}
        >
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>
          {t('groups.groupSettings', 'Group Settings')}
        </Text>
      </View>

      <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
        {/* Group Info Section */}
        <View
          style={[
            styles.section,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.sectionHeader}>
            <Ionicons name="information-circle" size={20} color={colors.primary} />
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              {t('groups.groupInfo', 'Group Information')}
            </Text>
          </View>

          {!permissionsReady ? (
            // The group document arrives with the members, so this card used to
            // render an empty name and a "?" avatar for a moment. Hold the shape
            // with a skeleton instead of flashing placeholder content.
            <>
              <View style={styles.pictureBlock}>
                <View
                  style={{
                    width: 88,
                    height: 88,
                    borderRadius: 44,
                    backgroundColor: colors.border,
                  }}
                />
              </View>
              {[0, 1, 2].map((row) => (
                <View
                  key={row}
                  style={[
                    styles.infoRow,
                    { borderBottomColor: colors.border, justifyContent: 'space-between' },
                  ]}
                >
                  <View
                    style={{
                      width: 90,
                      height: 12,
                      borderRadius: 6,
                      backgroundColor: colors.border,
                    }}
                  />
                  <View
                    style={{
                      width: row === 1 ? 130 : 100,
                      height: 12,
                      borderRadius: 6,
                      backgroundColor: colors.border,
                    }}
                  />
                </View>
              ))}
            </>
          ) : (
          <>

          {/* Group Picture */}
          <View style={[styles.infoRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>
              {t('groups.groupPicture', 'Group Picture')}
            </Text>
            <View style={styles.groupPictureRow}>
              {group?.group_picture_url ? (
                <Image
                  source={{ uri: group.group_picture_url }}
                  style={styles.groupPicturePreview}
                />
              ) : (
                <View style={[styles.groupPicturePlaceholder, { backgroundColor: colors.primary + '20' }]}>
                  <Text style={[styles.groupPicturePlaceholderText, { color: colors.primary }]}>
                    {(group?.name || groupName || '?')[0].toUpperCase()}
                  </Text>
                </View>
              )}
              {isAdmin && (
                <View style={styles.groupPictureActions}>
                  <TouchableOpacity
                    onPress={handleUploadGroupPicture}
                    disabled={isUploadingGroupPicture}
                    style={styles.groupPictureActionBtn}
                  >
                    {isUploadingGroupPicture ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Ionicons name="camera" size={18} color={colors.primary} />
                    )}
                  </TouchableOpacity>
                  {group?.group_picture_url && (
                    <TouchableOpacity
                      onPress={handleRemoveGroupPicture}
                      disabled={isUploadingGroupPicture}
                      style={styles.groupPictureActionBtn}
                    >
                      <Ionicons name="trash" size={18} color={colors.error} />
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>
          </View>

          <View style={[styles.infoRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>
              {t('groups.groupName', 'Group Name')}
            </Text>
            {isEditingName ? (
              <View style={styles.editRow}>
                <TextInput
                  value={editedName}
                  onChangeText={setEditedName}
                  style={[
                    styles.input,
                    { color: colors.text, borderColor: colors.border },
                  ]}
                  autoFocus
                />
                <TouchableOpacity
                  onPress={handleSaveName}
                  disabled={savingName}
                  style={styles.saveBtn}
                >
                  {savingName ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Ionicons
                      name="checkmark-circle"
                      size={24}
                      color={colors.primary}
                    />
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setIsEditingName(false)}
                  style={styles.cancelBtn}
                >
                  <Ionicons name="close-circle" size={24} color={colors.error} />
                </TouchableOpacity>
              </View>
            ) : (
              <View style={styles.nameDisplayRow}>
                <Text style={[styles.infoValue, { color: colors.text }]}>
                  {group?.name || groupName}
                </Text>
                {(isAdmin || !onlyAdminsEdit) && (
                  <TouchableOpacity
                    onPress={() => setIsEditingName(true)}
                    style={styles.editIcon}
                  >
                    <Ionicons name="pencil" size={16} color={colors.primary} />
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>

          <View style={[styles.infoRow, { borderBottomColor: colors.border }]}>
            <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>
              {t('groups.groupKey', 'Group Code')}
            </Text>
            {!isAdmin && onlyAdminsInvite ? (
              <View style={styles.keyRow}>
                <Ionicons
                  name="lock-closed-outline"
                  size={14}
                  color={colors.textSecondary}
                  style={{ marginRight: 6 }}
                />
                <Text style={[styles.infoValue, { color: colors.textSecondary }]}>
                  {t('groups.groupKeyAdminsOnly')}
                </Text>
              </View>
            ) : (
              <View style={styles.keyRow}>
                <Text style={[styles.infoValue, { color: colors.text }]}>
                  {group?.group_key || groupKey}
                </Text>
                <TouchableOpacity onPress={handleCopyKey} style={styles.copyIcon}>
                  <Ionicons name="copy-outline" size={18} color={colors.primary} />
                </TouchableOpacity>
              </View>
            )}
          </View>
          </>
          )}
        </View>

        {/* Invite & Share Section */}
        <View
          style={[
            styles.section,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.sectionHeader}>
            <Ionicons name="link" size={20} color={colors.primary} />
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              {t('groups.inviteSettings', 'Invite & Sharing')}
            </Text>
          </View>

          {!isAdmin && onlyAdminsInvite ? (
            // A placeholder in the same shape as the real row, so a normal
            // member sees where the invite link lives and why it is not theirs
            // to share — rather than the row quietly disappearing.
            <View
              style={[
                styles.actionRow,
                { backgroundColor: colors.surfaceVariant, opacity: 0.85 },
              ]}
            >
              <View style={styles.actionLeft}>
                <Ionicons
                  name="lock-closed-outline"
                  size={20}
                  color={colors.textSecondary}
                />
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={[styles.actionText, { color: colors.textSecondary }]}>
                    {t('groups.copyInviteLink', 'Copy Invite Link')}
                  </Text>
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 12,
                      marginTop: 2,
                    }}
                  >
                    {t(
                      'groups.inviteRestricted',
                      'Invite code & link sharing is restricted to group admins.'
                    )}
                  </Text>
                </View>
              </View>
              <Ionicons
                name="lock-closed"
                size={16}
                color={colors.textSecondary}
              />
            </View>
          ) : (
            <TouchableOpacity
              style={[
                styles.actionRow,
                { backgroundColor: colors.surfaceVariant },
              ]}
              onPress={handleCopyInviteLink}
            >
              <View style={styles.actionLeft}>
                <Ionicons name="copy-outline" size={20} color={colors.primary} />
                <Text style={[styles.actionText, { color: colors.text }]}>
                  {t('groups.copyInviteLink', 'Copy Invite Link')}
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={20}
                color={colors.textSecondary}
              />
            </TouchableOpacity>
          )}

          {isAdmin && (
            <TouchableOpacity
              style={[
                styles.actionRow,
                { backgroundColor: colors.surfaceVariant },
              ]}
              onPress={handleRegenerateInviteLink}
              disabled={regenerating}
            >
              <View style={styles.actionLeft}>
                <Ionicons
                  name="refresh-outline"
                  size={20}
                  color={colors.accent || colors.primary}
                />
                <Text style={[styles.actionText, { color: colors.text }]}>
                  {t('groups.regenerateLink', 'Regenerate Invite Link')}
                </Text>
              </View>
              {regenerating ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons
                  name="chevron-forward"
                  size={20}
                  color={colors.textSecondary}
                />
              )}
            </TouchableOpacity>
          )}
        </View>

        {/* ======================================================== */}
        {/* GROUP ADMINS SECTION (Visible to BOTH Admins & Users)    */}
        {/* ======================================================== */}
        <View
          style={[
            styles.section,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
              <Ionicons name="shield-checkmark" size={20} color={colors.primary} />
              <Text style={[styles.sectionTitle, { color: colors.text }]}>
                {t('groups.groupAdmins', 'Group Admins')} ({adminList.length})
              </Text>
            </View>

            {isAdmin && (
              <TouchableOpacity
                style={[
                  styles.addAdminBtn,
                  { backgroundColor: colors.primary + '18' },
                ]}
                onPress={() => setShowAddAdminModal(true)}
              >
                <Ionicons name="person-add" size={14} color={colors.primary} />
                <Text
                  style={{
                    color: colors.primary,
                    fontSize: 12,
                    fontWeight: '700',
                    marginLeft: 4,
                  }}
                >
                  {t('groups.addAdmin', 'Add Admin')}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {adminList.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontSize: 13, paddingVertical: 8 }}>
              {t('groups.noAdmins', 'No admins assigned yet.')}
            </Text>
          ) : (
            adminList.map((adminMember, index) => {
              const displayName =
                adminMember.profiles?.display_name ||
                adminMember.profiles?.email?.split('@')[0] ||
                'Admin';
              const initial = displayName.charAt(0).toUpperCase();
              const isCurrentUserItem =
                adminMember.user_id === currentUser?.uid ||
                adminMember.profiles?.id === currentUser?.uid;

              return (
                <View
                  key={adminMember.id || index}
                  style={[
                    styles.adminMemberRow,
                    {
                      borderBottomColor: colors.border,
                      borderBottomWidth: index === adminList.length - 1 ? 0 : 1,
                    },
                  ]}
                >
                  <View style={styles.adminMemberLeft}>
                    <View
                      style={[
                        styles.adminAvatar,
                        { backgroundColor: colors.primary + '20' },
                      ]}
                    >
                      <Ionicons name="person" size={20} color={colors.primary} />
                    </View>
                    <View style={styles.adminMemberInfo}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 6 }}>
                        <Text
                          style={[styles.adminMemberName, { color: colors.text }]}
                          numberOfLines={1}
                        >
                          {displayName}
                        </Text>
                        {isCurrentUserItem && (
                          <Text
                            style={{
                              fontSize: 11,
                              color: colors.textSecondary,
                              fontStyle: 'italic',
                            }}
                          >
                            ({t('groups.you', 'You')})
                          </Text>
                        )}
                      </View>
                      {adminMember.profiles?.email && (
                        <Text
                          style={[
                            styles.adminMemberEmail,
                            { color: colors.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {adminMember.profiles.email}
                        </Text>
                      )}
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                    <View
                      style={[
                        styles.adminBadge,
                        { backgroundColor: colors.success + '18' },
                      ]}
                    >
                      <Ionicons
                        name="shield-checkmark"
                        size={11}
                        color={colors.success}
                      />
                      <Text
                        style={[styles.adminBadgeText, { color: colors.success }]}
                      >
                        {t('groups.admin', 'Admin')}
                      </Text>
                    </View>

                    {isAdmin && !isCurrentUserItem && adminMember.user_id !== group?.created_by && (
                      <TouchableOpacity
                        onPress={() => handleDismissAdmin(adminMember)}
                        disabled={updatingAdminId === adminMember.id}
                        style={{ padding: 6, marginLeft: 8 }}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      >
                        {updatingAdminId === adminMember.id ? (
                          <ActivityIndicator size="small" color={colors.error} />
                        ) : (
                          <Ionicons name="trash-outline" size={18} color={colors.error} />
                        )}
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              );
            })
          )}
        </View>

        {/* ======================================================== */}
        {/* GROUP PERMISSIONS / ADMIN CONTROLS (WhatsApp style)       */}
        {/* ======================================================== */}
        {!permissionsReady ? (
          // The role is only known after every member and profile has been
          // read, so the toggles used to appear for a moment and then vanish
          // for a normal member. A skeleton holds the space instead, and
          // nothing flickers: no admin control is ever shown to a non-admin.
          <View
            style={[
              styles.section,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.sectionHeader}>
              <Ionicons name="settings" size={20} color={colors.muted} />
              <View
                style={{
                  width: 160,
                  height: 14,
                  borderRadius: 7,
                  backgroundColor: colors.border,
                }}
              />
            </View>
            {[0, 1, 2].map((row) => (
              <View
                key={row}
                style={[
                  styles.switchRow,
                  {
                    borderBottomColor: colors.border,
                    justifyContent: 'space-between',
                  },
                ]}
              >
                <View
                  style={{
                    width: row === 0 ? '45%' : '60%',
                    height: 12,
                    borderRadius: 6,
                    backgroundColor: colors.border,
                  }}
                />
                <View
                  style={{
                    width: 44,
                    height: 24,
                    borderRadius: 12,
                    backgroundColor: colors.border,
                  }}
                />
              </View>
            ))}
          </View>
        ) : isAdmin ? (
          <View
            style={[
              styles.section,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.sectionHeader}>
              <Ionicons name="settings" size={20} color={colors.primary} />
              <Text style={[styles.sectionTitle, { color: colors.text }]}>
                {t('groups.adminControls', 'Group Permissions (Admin Controls)')}
              </Text>
            </View>

            {/* Edit Group Info Permission */}
            <View style={[styles.switchRow, { borderBottomColor: colors.border }]}>
              <View style={styles.switchLabelBlock}>
                <Text style={[styles.switchTitle, { color: colors.text }]}>
                  {t('groups.editGroupSettings')}
                </Text>
              </View>
              <Switch
                value={onlyAdminsEdit}
                disabled={isUpdatingSetting}
                onValueChange={(val) => {
                  setOnlyAdminsEdit(val);
                  handleUpdateSetting('only_admins_edit', val);
                }}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={onlyAdminsEdit ? colors.secondary : '#f4f3f4'}
              />
            </View>

            {/* Who can send Buzz / Wake-up Alerts */}
            <View style={[styles.switchRow, { borderBottomColor: colors.border }]}>
              <View style={styles.switchLabelBlock}>
                <Text style={[styles.switchTitle, { color: colors.text }]}>
                  {t('groups.adminsOnlyBuzz', 'Only admins can buzz and wake up members')}
                </Text>
              </View>
              <Switch
                value={onlyAdminsBuzz}
                disabled={isUpdatingSetting}
                onValueChange={(val) => {
                  setOnlyAdminsBuzz(val);
                  handleUpdateSetting('only_admins_buzz', val);
                }}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={onlyAdminsBuzz ? colors.secondary : '#f4f3f4'}
              />
            </View>

            {/* Add Members Permission */}
            <View style={[styles.switchRow, { borderBottomColor: colors.border }]}>
              <View style={styles.switchLabelBlock}>
                <Text style={[styles.switchTitle, { color: colors.text }]}>
                  {t('groups.adminsOnlyInvite', 'Only admins can share invite code')}
                </Text>
              </View>
              <Switch
                value={onlyAdminsInvite}
                disabled={isUpdatingSetting}
                onValueChange={(val) => {
                  setOnlyAdminsInvite(val);
                  handleUpdateSetting('only_admins_invite', val);
                }}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={onlyAdminsInvite ? colors.secondary : '#f4f3f4'}
              />
            </View>
          </View>
        ) : (
          /* Regular Member: Group Rules & Permissions overview */
          <View
            style={[
              styles.section,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.sectionHeader}>
              <Ionicons
                name="shield-outline"
                size={20}
                color={colors.primary}
              />
              <Text style={[styles.sectionTitle, { color: colors.text }]}>
                {t('groups.groupRules', 'Group Rules & Permissions')}
              </Text>
            </View>

            <View style={[styles.infoRow, { borderBottomColor: colors.border }]}>
              <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>
                {t('groups.editingGroupInfo', 'Editing Group Info')}
              </Text>
              <Text
                style={[styles.infoValue, { color: colors.text, fontSize: 13 }]}
              >
                {onlyAdminsEdit ? t('groups.adminsOnlyShort', 'Admins Only') : t('groups.allMembersShort', 'All Members')}
              </Text>
            </View>

            <View style={[styles.infoRow, { borderBottomColor: colors.border }]}>
              <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>
                {t('groups.wakeUpBuzzes', 'Wake-Up Buzzes')}
              </Text>
              <Text
                style={[styles.infoValue, { color: colors.text, fontSize: 13 }]}
              >
                {onlyAdminsBuzz ? t('groups.adminsOnlyShort', 'Admins Only') : t('groups.allMembersShort', 'All Members')}
              </Text>
            </View>

            <View style={[styles.infoRow, { borderBottomColor: colors.border }]}>
              <Text style={[styles.infoLabel, { color: colors.textSecondary }]}>
                {t('groups.invitingNewMembers', 'Inviting New Members')}
              </Text>
              <Text
                style={[styles.infoValue, { color: colors.text, fontSize: 13 }]}
              >
                {onlyAdminsInvite ? t('groups.adminsOnlyShort', 'Admins Only') : t('groups.allMembersShort', 'All Members')}
              </Text>
            </View>
          </View>
        )}

        {/* Notifications & Personal Preference */}
        <View
          style={[
            styles.section,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.sectionHeader}>
            <Ionicons name="notifications-outline" size={20} color={colors.primary} />
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              Group Notifications
            </Text>
          </View>

          <View style={styles.switchRow}>
            <View style={styles.switchLabelBlock}>
              <Text style={[styles.switchTitle, { color: colors.text }]}>
                Mute Wake-Up Buzzes
              </Text>
              <Text style={[styles.switchSub, { color: colors.textSecondary }]}>
                Silence incoming alarms and buzzes from this group
              </Text>
            </View>
            <Switch
              value={muteNotifications}
              onValueChange={handleToggleMute}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={muteNotifications ? colors.secondary : '#f4f3f4'}
            />
          </View>
        </View>

        {/* Danger Zone Actions */}
        {!isAdmin ? (
          <TouchableOpacity
            style={[
              styles.leaveBtn,
              {
                backgroundColor: isDark
                  ? 'rgba(239, 68, 68, 0.1)'
                  : 'rgba(239, 68, 68, 0.08)',
                borderColor: isDark
                  ? 'rgba(239, 68, 68, 0.3)'
                  : 'rgba(239, 68, 68, 0.2)',
              },
            ]}
            onPress={handleLeaveGroup}
          >
            <Ionicons name="log-out-outline" size={20} color={colors.error} />
            <Text style={[styles.leaveBtnText, { color: colors.error }]}>
              {t('groups.leaveGroup', 'Leave Group')}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[
              styles.leaveBtn,
              {
                backgroundColor: isDark
                  ? 'rgba(239, 68, 68, 0.1)'
                  : 'rgba(239, 68, 68, 0.08)',
                borderColor: isDark
                  ? 'rgba(239, 68, 68, 0.3)'
                  : 'rgba(239, 68, 68, 0.2)',
              },
            ]}
            onPress={handleDeleteGroup}
          >
            <Ionicons name="trash-outline" size={20} color={colors.error} />
            <Text style={[styles.leaveBtnText, { color: colors.error }]}>
              {t('groups.deleteGroup', 'Disband & Delete Group')}
            </Text>
          </TouchableOpacity>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* ======================================================== */}
      {/* ADD GROUP ADMIN MODAL (WhatsApp style)                   */}
      {/* ======================================================== */}
      <Modal
        visible={showAddAdminModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowAddAdminModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalContent,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: colors.text }]}>
                  {t('groups.addAdmin', 'Add Group Admin')}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  Select a member to grant admin permissions
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowAddAdminModal(false)}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            {/* Search filter input */}
            <View
              style={[
                styles.modalSearchBox,
                { backgroundColor: colors.surfaceVariant },
              ]}
            >
              <Ionicons
                name="search-outline"
                size={18}
                color={colors.textSecondary}
              />
              <TextInput
                value={adminSearch}
                onChangeText={setAdminSearch}
                placeholder={t('groups.searchMemberPlaceholder', 'Search member name or email...')}
                placeholderTextColor={colors.textSecondary}
                style={[styles.modalSearchInput, { color: colors.text }]}
              />
            </View>

            {candidateMembers.length === 0 ? (
              <View style={{ paddingVertical: 40, alignItems: 'center' }}>
                <Ionicons
                  name="people-outline"
                  size={44}
                  color={colors.textSecondary}
                />
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 14,
                    marginTop: 10,
                  }}
                >
                  {regularMembers.length === 0
                    ? t('groups.allAdminsAlready', 'All group members are already admins.')
                    : t('groups.noMatchingMembers', 'No matching members found.')}
                </Text>
              </View>
            ) : (
              <FlatList
                data={candidateMembers}
                keyExtractor={(item) => item.id}
                style={{ maxHeight: 340 }}
                renderItem={({ item }) => {
                  const name =
                    item.profiles?.display_name ||
                    item.profiles?.email?.split('@')[0] ||
                    'Member';
                  const initial = name.charAt(0).toUpperCase();

                  return (
                    <TouchableOpacity
                      style={[
                        styles.candidateRow,
                        { borderBottomColor: colors.border },
                      ]}
                      onPress={() => handlePromoteToAdmin(item)}
                      disabled={updatingAdminId === item.id}
                    >
                      <View style={styles.adminMemberLeft}>
                        <View
                          style={[
                            styles.adminAvatar,
                            { backgroundColor: colors.primary + '20' },
                          ]}
                        >
                          <Ionicons name="person" size={20} color={colors.primary} />
                        </View>
                        <View style={styles.adminMemberInfo}>
                          <Text
                            style={[
                              styles.adminMemberName,
                              { color: colors.text },
                            ]}
                          >
                            {name}
                          </Text>
                          {item.profiles?.email && (
                            <Text
                              style={[
                                styles.adminMemberEmail,
                                { color: colors.textSecondary },
                              ]}
                            >
                              {item.profiles.email}
                            </Text>
                          )}
                        </View>
                      </View>

                      {updatingAdminId === item.id ? (
                        <ActivityIndicator size="small" color={colors.primary} />
                      ) : (
                        <View
                          style={[
                            styles.makeAdminBtn,
                            { backgroundColor: colors.primary },
                          ]}
                        >
                          <Text
                            style={{
                              color: colors.onPrimaryFill || '#fff',
                              fontSize: 12,
                              fontWeight: '700',
                            }}
                          >
                            {t('groups.makeAdmin', 'Make Admin')}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                }}
              />
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 20,
    paddingBottom: 16,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  backButton: {
    padding: 8,
    marginRight: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  container: {
    flex: 1,
    padding: 16,
  },
  section: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    columnGap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  infoLabel: {
    fontSize: 14,
  },
  infoValue: {
    fontSize: 15,
    fontWeight: '600',
  },
  nameDisplayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
  },
  editIcon: {
    padding: 4,
  },
  editRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
    flex: 1,
    justifyContent: 'flex-end',
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontSize: 14,
    maxWidth: 160,
  },
  saveBtn: {
    padding: 4,
  },
  cancelBtn: {
    padding: 4,
  },
  groupPictureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 12,
  },
  groupPicturePreview: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  groupPicturePlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupPicturePlaceholderText: {
    fontSize: 18,
    fontWeight: '700',
  },
  groupPictureActions: {
    flexDirection: 'row',
    columnGap: 8,
  },
  groupPictureActionBtn: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.05)',
  },
  keyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
  },
  copyIcon: {
    padding: 4,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 12,
    marginBottom: 8,
  },
  actionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 12,
  },
  actionText: {
    fontSize: 15,
    fontWeight: '500',
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  switchLabelBlock: {
    flex: 1,
    paddingRight: 12,
  },
  switchTitle: {
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 2,
  },
  switchSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  // Admin list styling
  addAdminBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  adminMemberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  adminMemberLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 12,
    flex: 1,
  },
  adminAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  adminAvatarText: {
    fontSize: 15,
    fontWeight: '700',
  },
  adminMemberInfo: {
    flex: 1,
  },
  adminMemberName: {
    fontSize: 14,
    fontWeight: '600',
  },
  adminMemberEmail: {
    fontSize: 12,
    marginTop: 2,
  },
  adminBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  adminBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  dismissBtn: {
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  // Add Admin Modal styling
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 20,
    maxHeight: '80%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    marginBottom: 14,
    columnGap: 8,
  },
  modalSearchInput: {
    flex: 1,
    fontSize: 14,
    padding: 0,
  },
  candidateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  makeAdminBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  leaveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 8,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 8,
  },
  leaveBtnText: {
    fontSize: 16,
    fontWeight: '600',
  },
});

export default GroupSettingsScreen;

